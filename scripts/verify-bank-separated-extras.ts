import assert from "node:assert/strict";
import { calculateBankDay, type BankDayInput } from "@/lib/time-bank";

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
assert.equal(result.debit, 3);
assert.equal(result.delta, 13);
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
console.log("PASS: separate extras before/after ordinary shift, exact minutes, independent normal tolerance, correct lunch selection, rejected middle extras, weekend totals and immutable punches.");
