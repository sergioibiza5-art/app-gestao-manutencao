import assert from "node:assert/strict";
import { bankLunchBreaks, remapBankLunchAfter, calculateBankDay, type BankDayInput } from "@/lib/time-bank";

const sample: BankDayInput = {
  day: "2026-01-22", kind: "NORMAL", morningOnly: false, lunchMinutes: 60, lunchAfter: 0,
  scheduleStart: "08:30", scheduleEnd: "17:30",
  intervals: [
    { start: "06:47", end: "07:03", returned: true },
    { start: "08:14", end: "12:05", returned: false },
    { start: "12:51", end: "17:11", returned: false },
  ],
};
const original = structuredClone(sample);
const result = calculateBankDay(sample);
assert.equal(result.returnedMinutes, 16);
assert.equal(result.credit, 16);
assert.equal(result.debit, 19);
assert.equal(result.delta, -3);
assert.equal(result.lunchActual, 46);
assert.equal(result.lunchDeduction, 14);
assert.deepEqual(sample, original);

const ordinary = [
  { start: "08:00", end: "12:00", returned: false },
  { start: "12:30", end: "16:39", returned: false },
];
const smallExtra = { ...sample, day: "2026-02-02", lunchMinutes: 30, scheduleStart: null, scheduleEnd: null };
assert.equal(calculateBankDay({ ...smallExtra, intervals: [{ start: "06:00", end: "06:05", returned: true }, ...ordinary] }).delta, 5);
assert.equal(calculateBankDay({ ...smallExtra, intervals: [...ordinary, { start: "19:00", end: "19:05", returned: true }] }).delta, 5);
assert.equal(calculateBankDay({ ...smallExtra, intervals: [{ start: "06:00", end: "06:05", returned: true }, ...ordinary, { start: "19:00", end: "19:05", returned: true }] }).delta, 10);
assert.throws(() => calculateBankDay({ ...smallExtra, intervals: [ordinary[0], { start: "12:05", end: "12:10", returned: true }, ordinary[1]] }), /não entre eles/);
assert.equal(calculateBankDay({ ...smallExtra, day: "2026-02-07", intervals: [{ start: "06:00", end: "06:05", returned: true }, ...ordinary] }).credit, 494);
const november: BankDayInput = {
  ...sample, day: "2026-11-16", scheduleStart: "08:00", scheduleEnd: "17:00",
  intervals: [{ start: "06:59", end: "07:06", returned: true }, { start: "07:58", end: "13:15", returned: false }, { start: "14:15", end: "17:14", returned: false }, { start: "", end: "", returned: false }],
};
assert.deepEqual(bankLunchBreaks(november.intervals), [{ after: 0, fromPeriod: 2, toPeriod: 3, start: "13:15", end: "14:15" }]);
assert.equal(calculateBankDay(november).delta, 21);
const unmarked = november.intervals.map(i => ({ ...i, returned: false }));
assert.equal(remapBankLunchAfter(unmarked, november.intervals, 1), 0);
assert.equal(remapBankLunchAfter(november.intervals, unmarked, 0), 1);
assert.equal(remapBankLunchAfter(unmarked, november.intervals, 0), null);
assert.equal(remapBankLunchAfter(unmarked, november.intervals, null), null);
assert.equal(remapBankLunchAfter(november.intervals, november.intervals.map((i, n) => n === 1 ? { ...i, end: "13:16" } : i), 0), 0);
console.log("PASS: separate extras before/after ordinary shift, exact minutes, independent normal tolerance, correct lunch selection, rejected middle extras, weekend totals and immutable punches.");
