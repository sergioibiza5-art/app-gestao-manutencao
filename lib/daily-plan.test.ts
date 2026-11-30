import test from "node:test";
import assert from "node:assert/strict";
import { assignedTaskPlanHref, dailyPlanRange, lisbonDateValue } from "./daily-plan";

test("Default daily range remains a single Lisbon day", () => {
  const range = dailyPlanRange("2026-11-15");
  assert.equal(range.period, "day");
  assert.equal(range.start.toISOString(), "2026-11-15T00:00:00.000Z");
  assert.equal(range.end.toISOString(), "2026-11-15T23:59:59.999Z");
});

test("Month covers first and last Lisbon days, including December rollover and leap February", () => {
  for (const [input, first, next] of [["2026-11", "2026-11-01", "2026-12-01"], ["2026-12-17", "2026-12-01", "2027-01-01"], ["2028-02", "2028-02-01", "2028-03-01"]]) {
    const range = dailyPlanRange(input, "month");
    assert.equal(range.dateValue, first);
    assert.equal(range.start.toISOString(), `${first}T00:00:00.000Z`);
    assert.equal(new Date(range.end.getTime() + 1).toISOString(), `${next}T00:00:00.000Z`);
  }
});

test("Month boundaries respect summer time and both DST transitions", () => {
  const july = dailyPlanRange("2026-07", "month");
  assert.equal(july.start.toISOString(), "2026-06-30T23:00:00.000Z");
  assert.equal(july.end.toISOString(), "2026-07-31T22:59:59.999Z");
  assert.ok(july.dateLabel.includes("julho"));
  const march = dailyPlanRange("2026-03", "month"), october = dailyPlanRange("2026-10", "month");
  assert.equal((march.end.getTime() + 1 - march.start.getTime()) / 3600000, 31 * 24 - 1);
  assert.equal((october.end.getTime() + 1 - october.start.getTime()) / 3600000, 31 * 24 + 1);
});

test("Invalid dates safely fall back to the current Lisbon day/month", () => {
  for (const value of ["2026-02-31", "2026-13-01", "not-a-date", "9999-12-31"]) {
    assert.equal(dailyPlanRange(value).dateValue, lisbonDateValue());
    assert.equal(dailyPlanRange(value, "month").dateValue.slice(0, 7), lisbonDateValue().slice(0, 7));
  }
});

test("Assignment alerts open the task's month and person, including Lisbon summer boundaries", () => {
  const href = assignedTaskPlanHref({ id: "task1", assignedToId: "person1", dueDate: new Date("2032-06-30T23:00:00Z"), nextDue: null, startDate: new Date("2032-01-01T00:00:00Z") });
  const url = new URL(href, "https://example.invalid");
  assert.equal(url.searchParams.get("periodo"), "mes");
  assert.equal(url.searchParams.get("date"), "2032-07");
  assert.equal(url.searchParams.get("userId"), "person1");
  assert.equal(url.hash, "#task-task1");
});
