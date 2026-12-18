import test from "node:test";
import assert from "node:assert/strict";
import { assessBankDay, bankLunchForDate, decimalBankMinutes, calculateBankDay, bankBalance, signedBankMinutes, readWorkSchedules, workScheduleForDate, type BankDayInput } from "./time-bank";
const base: BankDayInput = { day: "2026-12-11", kind: "NORMAL", morningOnly: false, lunchMinutes: 30, lunchAfter: 0, intervals: [{ start: "08:00", end: "12:00", returned: false }, { start: "12:30", end: "16:30", returned: false }] };

test("explicit no-work confirmation debits only the unjustified part without lunch", () => {
  const input = { ...base, kind: "EXEMPT", intervals: [], justifiedMinutes: 240, lunchMinutes: null, noWorkConfirmed: true };
  for (const [justifiedMinutes, debit] of [[0, 480], [60, 420], [240, 240], [480, 0]] as const) {
    const result = calculateBankDay({ ...input, justifiedMinutes });
    assert.equal(result.worked, 0); assert.equal(result.credit, 0); assert.equal(result.debit, debit); assert.equal(result.delta, debit ? -debit : 0); assert.equal(result.lunchDeduction, 0);
  }
  assert.equal(calculateBankDay({ ...input, kind: "NORMAL" }).debit, 480);
  assert.equal(calculateBankDay({ ...input, justifiedMinutes: null }).debit, 0);
  assert.equal(assessBankDay(input).automatic, false);
  assert.throws(() => calculateBankDay({ ...input, noWorkConfirmed: false }), /Sem picagens normais/);
  assert.throws(() => calculateBankDay({ ...input, intervals: base.intervals }), /períodos de trabalho vazios/);
  assert.throws(() => calculateBankDay({ ...input, kind: "COMPENSATION" }), /dia normal ou ausência justificada/);
  assert.throws(() => calculateBankDay({ ...input, justifiedMinutes: 481 }), /entre 00:00 e 08:00/);
});

test("entry clips early arrivals, late and exit grace are strict at ten minutes, and originals remain intact", () => {
  const input = { ...base, lunchMinutes: 60, scheduleStart: "08:00", scheduleEnd: "17:00", intervals: [{ start: "07:51", end: "12:00", returned: false }, { start: "13:00", end: "17:09", returned: false }] };
  const original = structuredClone(input);
  assert.equal(calculateBankDay(input).delta, 0); assert.equal(calculateBankDay(input).scheduleAdjustment, -18); assert.deepEqual(input, original);
  for (const start of ["07:51", "07:59", "08:00", "08:09"]) for (const end of ["16:51", "17:00", "17:09"]) {
    assert.equal(calculateBankDay({ ...input, intervals: [{ ...input.intervals[0], start }, { ...input.intervals[1], end }] }).delta, 0);
  }
  for (const [start, end, delta] of [["07:50", "17:00", 0], ["08:00", "17:10", 10], ["08:10", "17:00", -10], ["08:00", "16:50", -10], ["08:09", "17:10", 10], ["07:50", "16:51", 0]] as const) assert.equal(calculateBankDay({ ...input, intervals: [{ ...input.intervals[0], start }, { ...input.intervals[1], end }] }).delta, delta);
  const zeroAdjustment = calculateBankDay({ ...input, intervals: [{ ...input.intervals[0], start: "08:09" }, input.intervals[1]] });
  assert.equal(zeroAdjustment.scheduleAdjustment, 0); assert(zeroAdjustment.scheduleAdjusted);
  assert.equal(calculateBankDay({ ...input, scheduleStart: null, scheduleEnd: null }).delta, 18);
  assert.equal(calculateBankDay({ ...input, intervals: [{ ...input.intervals[0], start: "08:09" }, { ...input.intervals[1], start: "13:10", end: "16:51" }] }).debit, 10);
});

test("schedule leaves lunch, return visits, weekends, holidays and incomplete punches exact", () => {
  const input = { ...base, scheduleStart: "08:00", scheduleEnd: "16:30", intervals: [{ start: "07:55", end: "12:00", returned: false }, { start: "12:20", end: "16:35", returned: false }, { start: "18:00", end: "18:05", returned: true }] };
  const calc = calculateBankDay(input); assert.equal(calc.credit, 5); assert.equal(calc.lunchDeduction, 10); assert.equal(calc.returnedMinutes, 5); assert.equal(calc.consideredIntervals[1].start, "12:20");
  for (const day of ["2026-12-12", "2026-12-13"]) assert.equal(calculateBankDay({ ...input, day }).delta, 505);
  assert.equal(calculateBankDay({ ...input, kind: "HOLIDAY" }).scheduleAdjustment, 0);
  assert.throws(() => calculateBankDay({ ...input, intervals: [{ start: "08:00", end: "", returned: false }] }));
  assert.throws(() => calculateBankDay({ ...input, scheduleEnd: null }));
});

test("habitual schedule histories are dated and validated without assuming an earlier schedule", () => {
  const history = readWorkSchedules([{ from: "2026-03-01", start: "09:00", end: "18:00" }, { from: "2026-01-01", start: "08:00", end: "17:00" }]);
  assert.equal(workScheduleForDate(history, "2025-12-31"), null);
  assert.equal(workScheduleForDate(history, "2026-02-28")?.start, "08:00");
  assert.equal(workScheduleForDate(history, "2026-03-01")?.start, "09:00");
  assert.throws(() => readWorkSchedules([{ from: "2026-01-01", start: "17:00", end: "08:00" }]));
  assert.throws(() => readWorkSchedules([history[0], history[0]]));
});
test("automatic assessment: weekend rest, <=30 credit; deficits, >30 and incomplete punches require review", () => {
  const rest = assessBankDay({ ...base, day: "2026-12-05", intervals: [], lunchMinutes: null });
  assert.equal(rest.kind, "REST"); assert(rest.automatic); assert.equal(rest.proposedMinutes, 0);
  for (const [end, expected, automatic] of [["16:39", 0, true], ["16:40", 10, true], ["17:00", 30, true], ["17:01", 31, false], ["16:29", -1, false]] as const) {
    const outcome = assessBankDay({ ...base, intervals: [base.intervals[0], { ...base.intervals[1], end }] });
    assert.equal(outcome.proposedMinutes, expected); assert.equal(outcome.automatic, automatic);
  }
  assert(!assessBankDay({ ...base, intervals: [] }).automatic);
  assert(!assessBankDay({ ...base, intervals: [{ start: "08:00", end: "", returned: false }] }).automatic);
  const weekend = assessBankDay({ ...base, day: "2026-12-05", intervals: [{ start: "08:00", end: "08:05", returned: false }], lunchMinutes: null });
  assert(weekend.automatic); assert.equal(weekend.proposedMinutes, 5);
  const returned = assessBankDay({ ...base, intervals: [...base.intervals, { start: "19:00", end: "19:05", returned: true }] });
  assert(returned.automatic); assert.equal(returned.proposedMinutes, 5);
  assert(assessBankDay({ ...base, kind: "EXEMPT", intervals: [] }).automatic);
  assert(!assessBankDay({ ...base, kind: "EXEMPT", intervals: [{ start: "08:00", end: "14:00", returned: false }] }).automatic);
});
test("January 2026 lunch is fixed at 60; February onward uses each employee's setting", () => {
  for (const setting of [null, 30, 60]) {
    assert.equal(bankLunchForDate("2026-01-01", setting), 60);
    assert.equal(bankLunchForDate("2026-01-31", setting), 60);
    assert.equal(bankLunchForDate("2026-02-01", setting), setting);
    assert.equal(bankLunchForDate("2027-01-01", setting), setting);
  }
});
test("paid decimal hours preserve the confirmed meaning, not clock notation", () => {
  assert.equal(decimalBankMinutes("9.5"), 570);
  assert.equal(decimalBankMinutes("10,15"), 609);
  assert.equal(decimalBankMinutes("2.5"), 150);
  assert.throws(() => decimalBankMinutes("9:30"));
  assert.throws(() => decimalBankMinutes("0.01"));
  assert.throws(() => decimalBankMinutes("-2"));
});
test("daily threshold: nine ignored, ten and eleven fully credited", () => {
  for (const [extra, expected] of [[9, 0], [10, 10], [11, 11]]) {
    const input = structuredClone(base); input.intervals[1].end = `16:${30 + extra}`;
    assert.equal(calculateBankDay(input).delta, expected);
  }
});
test("short lunch never earns time; excessive lunch is not deducted twice", () => {
  let input = structuredClone(base); input.intervals[1].start = "12:20";
  assert.equal(calculateBankDay(input).delta, 0);
  assert.equal(calculateBankDay(input).lunchDeduction, 10);
  input = structuredClone(base); input.intervals[1].start = "12:45";
  assert.equal(calculateBankDay(input).delta, -15);
  input.lunchMinutes = 60;
  assert.equal(calculateBankDay(input).delta, -30);
});
test("weekends and holidays count every worked minute without forced lunch", () => {
  const input = { ...base, intervals: [{ start: "08:00", end: "08:05", returned: false }], lunchMinutes: null, lunchAfter: null };
  for (const day of ["2026-12-12", "2026-12-13"]) assert.equal(calculateBankDay({ ...input, day }).delta, 5);
  assert.equal(calculateBankDay({ ...input, day: "2026-12-08", kind: "HOLIDAY" }).delta, 5);
});
test("return visits are fully credited independently from ordinary threshold and debt", () => {
  const input = structuredClone(base); input.intervals.push({ start: "19:00", end: "19:05", returned: true });
  assert.equal(calculateBankDay(input).credit, 5);
  input.intervals[1].end = "16:39";
  assert.equal(calculateBankDay(input).credit, 5);
  input.intervals[1].end = "15:30";
  const result = calculateBankDay(input); assert.equal(result.credit, 5); assert.equal(result.debit, 60); assert.equal(result.delta, -55);
});
test("morning-only requires explicit confirmation, exempt absences do not generate debt", () => {
  const input = { ...base, intervals: [{ start: "08:00", end: "12:00", returned: false }], morningOnly: true, lunchAfter: null };
  assert.equal(calculateBankDay(input).delta, -240);
  assert.equal(calculateBankDay({ ...input, kind: "EXEMPT" }).delta, 0);
  assert.equal(calculateBankDay({ ...base, intervals: [], kind: "EXEMPT" }).delta, 0);
  assert.equal(calculateBankDay({ ...base, intervals: [], kind: "COMPENSATION" }).delta, -480);
  assert.throws(() => calculateBankDay({ ...base, intervals: [] }));
});
test("missing punches, unknown lunches, overlap and overnight are never fabricated", () => {
  assert.throws(() => calculateBankDay({ ...base, lunchMinutes: null }));
  assert.throws(() => calculateBankDay({ ...base, intervals: [{ start: "08:00", end: "", returned: false }] }));
  assert.throws(() => calculateBankDay({ ...base, intervals: [{ start: "22:00", end: "06:00", returned: false }] }));
  assert.throws(() => calculateBankDay({ ...base, intervals: [...base.intervals, { start: "12:00", end: "14:00", returned: true }] }));
  assert.throws(() => calculateBankDay({ ...base, day: "2026-02-30" }));
  assert.throws(() => calculateBankDay({ ...base, kind: "toString" }));
});
test("approved movements offset negatives, opening cutoff prevents double counting and never expires", () => {
  const movements = [{ day: "2025-12-31", minutes: 90 }, { day: "2026-01-02", minutes: -60 }, { day: "2027-01-02", minutes: 60 }];
  assert.equal(bankBalance(null, movements).available, null);
  assert.equal(bankBalance({ openingThrough: "2025-12-31", openingMinutes: 120 }, movements).available, 120);
  assert.equal(signedBankMinutes("-01:05"), -65);
  assert.throws(() => signedBankMinutes("1:99"));
});
test("clock-change ambiguities are flagged, ordinary daytime work is unaffected", () => {
  for (const day of ["2026-03-29", "2026-10-25"]) {
    assert.throws(() => calculateBankDay({ ...base, day, intervals: [{ start: "01:00", end: "03:00", returned: false }] }), /mudança da hora/);
    assert.equal(calculateBankDay({ ...base, day, intervals: [{ start: "08:00", end: "08:05", returned: false }] }).delta, 5);
  }
});
test("explicit justified hours reduce the work target and preserve extra thresholds", () => {
  const input = { ...base, kind: "EXEMPT", morningOnly: true, justifiedMinutes: 60, intervals: [{ start: "08:00", end: "14:00", returned: false }] };
  assert.equal(calculateBankDay(input).debit, 60);
  assert.equal(calculateBankDay({ ...input, intervals: [{ start: "08:00", end: "16:00", returned: false }] }).credit, 60);
  assert.throws(() => calculateBankDay({ ...input, intervals: [] }));
  assert.throws(() => calculateBankDay({ ...input, justifiedMinutes: 481 }));
  const consultation = { ...base, kind: "EXEMPT", justifiedMinutes: 120, scheduleStart: "07:00", scheduleEnd: "15:30", intervals: [{ start: "07:45", end: "08:45", returned: false }, { start: "13:00", end: "18:30", returned: false }] };
  const result = calculateBankDay(consultation);
  assert.equal(result.requiredMinutes, 360); assert.equal(result.effective, 390); assert.equal(result.credit, 30); assert.equal(result.debit, 0); assert.equal(result.lunchDeduction, 0);
  assert.equal(assessBankDay(consultation).automatic, true);
  for (const [end, credit, debit] of [["17:30", 0, 30], ["18:00", 0, 0], ["18:09", 0, 0], ["18:10", 10, 0], ["18:31", 31, 0]] as const) {
    const sample = { ...consultation, intervals: [consultation.intervals[0], { ...consultation.intervals[1], end }] };
    assert.equal(calculateBankDay(sample).credit, credit); assert.equal(calculateBankDay(sample).debit, debit);
  }
  assert.equal(assessBankDay({ ...consultation, intervals: [consultation.intervals[0], { ...consultation.intervals[1], end: "18:31" }] }).automatic, false);
  assert.equal(calculateBankDay({ ...consultation, justifiedMinutes: null }).credit, 0);
  assert("reviewReason" in assessBankDay({ ...consultation, justifiedMinutes: null }).calculation);
  assert.equal(calculateBankDay({ ...consultation, intervals: [...consultation.intervals, { start: "20:00", end: "20:05", returned: true }] }).credit, 35);
  assert.equal(calculateBankDay({ ...consultation, day: "2026-12-12" }).credit, 390);
});
