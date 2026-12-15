import assert from "node:assert/strict";
import { calculateBankDay, type BankDayInput } from "@/lib/time-bank";

const normal: BankDayInput = { day: "2026-02-02", kind: "NORMAL", morningOnly: false, lunchMinutes: 30, lunchAfter: 0, scheduleStart: "08:00", scheduleEnd: "16:30", intervals: [] };
function day(entry: string, start = "08:00", end = "16:30") {
  return { ...normal, scheduleStart: start, scheduleEnd: end, intervals: [{ start: entry, end: "12:00", returned: false }, { start: "12:30", end, returned: false }] };
}
for (const entry of ["07:00", "07:30", "07:40", "07:48", "07:50", "07:59", "08:00", "08:01", "08:05", "08:09"]) {
  const input = day(entry), original = structuredClone(input), result = calculateBankDay(input);
  assert.equal(result.delta, 0, entry); assert.equal(result.effective, 480, entry); assert.equal(result.consideredIntervals[0].start, "08:00"); assert.deepEqual(input, original);
}
assert.equal(calculateBankDay(day("08:10")).debit, 10);
assert.equal(calculateBankDay(day("08:14")).debit, 14);
assert.equal(calculateBankDay(day("08:20")).debit, 20);
assert.equal(calculateBankDay(day("08:20", "08:30", "17:00")).delta, 0);
assert.equal(calculateBankDay(day("08:39", "08:30", "17:00")).debit, 0);
assert.equal(calculateBankDay(day("08:40", "08:30", "17:00")).debit, 10);
const screenshot = { ...normal, intervals: [{ start: "07:48", end: "12:01", returned: false }, { start: "12:54", end: "16:02", returned: false }] };
const picture = calculateBankDay(screenshot); assert.equal(picture.worked, 441); assert.equal(picture.effective, 429); assert.equal(picture.debit, 51); assert.equal(picture.lunchActual, 53); assert.equal(picture.lunchDeduction, 0);
const extra = { ...day("07:48"), intervals: [{ start: "06:00", end: "06:05", returned: true }, ...day("07:48").intervals] };
assert.equal(calculateBankDay(extra).credit, 5);
assert.equal(calculateBankDay({ ...day("07:48"), day: "2026-02-07" }).credit, 492);
assert.equal(calculateBankDay({ ...day("07:48"), kind: "HOLIDAY" }).credit, 492);
assert.throws(() => calculateBankDay({ ...normal, intervals: [{ start: "06:00", end: "06:05", returned: false }, ...day("08:00").intervals] }), /extra separado/);
const exitGrace = day("07:48"); exitGrace.intervals[1].end = "16:21"; assert.equal(calculateBankDay(exitGrace).delta, 0);
exitGrace.intervals[1].end = "16:20"; assert.equal(calculateBankDay(exitGrace).debit, 10);
console.log("PASS: no ordinary early-entry credit, 9/10-minute lateness boundary, planned half-hour shifts, screenshot deficit 51m, exact extras/weekends/holidays, unchanged exit grace and immutable punches.");
