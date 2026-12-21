import test from "node:test";
import assert from "node:assert/strict";
import { workOrderDuration } from "./work-order-duration";

test("Screenshot example, hours, overnight and multi-day intervals", () => {
  assert.deepEqual(workOrderDuration("2026-11-27T07:31", "2026-11-27T07:59"), { hours: 0, minutes: 28 });
  assert.deepEqual(workOrderDuration("2026-11-27T07:31", "2026-11-27T10:55"), { hours: 3, minutes: 24 });
  assert.deepEqual(workOrderDuration("2026-11-27T23:40", "2026-11-28T01:15"), { hours: 1, minutes: 35 });
  assert.deepEqual(workOrderDuration("2026-11-27T07:31", "2026-11-29T07:31"), { hours: 48, minutes: 0 });
});
test("Missing, invalid, reversed and zero intervals", () => {
  assert.equal(workOrderDuration("", "2026-11-27T07:59"), null);
  assert.equal(workOrderDuration("2026-11-27T07:31", ""), null);
  assert.equal(workOrderDuration("2026-02-30T07:31", "2026-03-01T07:59"), null);
  assert.equal(workOrderDuration("2026-11-27T07:59", "2026-11-27T07:31"), null);
  assert.deepEqual(workOrderDuration("2026-11-27T07:31", "2026-11-27T07:31"), { hours: 0, minutes: 0 });
});
test("Elapsed time uses Europe/Lisbon, independently of the browser time zone", () => {
  assert.deepEqual(workOrderDuration("2026-03-29T00:30", "2026-03-29T02:30"), { hours: 1, minutes: 0 });
  assert.deepEqual(workOrderDuration("2026-10-25T00:30", "2026-10-25T02:30"), { hours: 3, minutes: 0 });
});
