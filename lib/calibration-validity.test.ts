import test from "node:test";
import assert from "node:assert/strict";
import { calculatedCalibrationValidity, calibrationValidity } from "./calibration-validity";

test("All periodicities use calendar months", () => {
  for (const [period, date] of [["Mensal", "2026-02-10"], ["Trimestral", "2026-04-10"], ["Quadrimestral", "2026-05-10"], ["Semestral", "2026-07-10"], ["Anual", "2027-01-10"], ["Bienal", "2028-01-10"], ["Trienal", "2029-01-10"], ["Quinquenal", "2031-01-10"]]) assert.equal(calculatedCalibrationValidity("2026-01-10", period), date);
});
test("End of month, leap years and invalid or incomplete inputs", () => {
  assert.equal(calculatedCalibrationValidity("2026-01-31", "Mensal"), "2026-02-28");
  assert.equal(calculatedCalibrationValidity("2028-01-31", "Mensal"), "2028-02-29");
  assert.equal(calculatedCalibrationValidity("2028-02-29", "Anual"), "2029-02-28");
  assert.equal(calculatedCalibrationValidity("2026-08-31", "Semestral"), "2027-02-28");
  for (const date of ["", "2026-02-30", "not a date", "2026-13-01"]) assert.equal(calculatedCalibrationValidity(date, "Anual"), "");
  assert.equal(calculatedCalibrationValidity("2026-01-10", ""), "");
});
test("Manual date or deliberate absence takes precedence; auto ignores supplied date", () => {
  const date = new Date("2026-01-10"), supplied = new Date("2026-12-15");
  assert.equal(calibrationValidity(date, "Anual", supplied, true).nextDueDate, supplied);
  assert.equal(calibrationValidity(date, "Anual", null, true).nextDueDate, null);
  assert.equal(calibrationValidity(date, "Anual", supplied, false).nextDueDate?.toISOString().slice(0, 10), "2027-01-10");
});
