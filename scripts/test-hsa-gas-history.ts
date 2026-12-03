import assert from "node:assert/strict";
import { gasEventRevision, replayGasIncident } from "@/lib/hsa-gas-history";
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 10));
const event = (
  kind: string,
  day: number,
  result = "",
  operatingHours: number | null = null,
) => ({
  kind,
  occurredAt: at(day),
  createdAt: at(day),
  result,
  operatingHours,
  description: kind,
});
const leak = event("LEAK", 1),
  repair = event("REPAIR", 2),
  check = event("FOLLOWUP", 4, "PASS", 24);
assert.deepEqual(replayGasIncident([check, leak, repair]), {
  detectedAt: at(1),
  description: "LEAK",
  repairedAt: at(2),
  verifiedAt: at(4),
});
assert.throws(() =>
  replayGasIncident([{ ...leak, occurredAt: at(3) }, repair, check]),
);
assert.throws(() =>
  replayGasIncident([leak, { ...repair, occurredAt: at(5) }, check]),
);
assert.throws(() =>
  replayGasIncident([leak, repair, { ...check, operatingHours: 23 }]),
);
assert.throws(() =>
  replayGasIncident([leak, repair, check, event("REPAIR", 6)]),
);
assert.throws(() => replayGasIncident([leak, event("CHECK", 3, "PASS")]));
assert.equal(
  replayGasIncident([leak, repair, { ...check, result: "FAIL" }]).repairedAt,
  null,
);
assert.equal(
  replayGasIncident([
    leak,
    repair,
    { ...check, result: "FAIL" },
    event("REPAIR", 6),
    event("FOLLOWUP", 8, "PASS", 24),
  ]).verifiedAt?.valueOf(),
  at(8).valueOf(),
);
assert.throws(() => replayGasIncident([event("CHECK", 1, "PASS")]));
assert.equal(
  replayGasIncident([event("CHECK", 1, "FAIL")]).detectedAt.valueOf(),
  at(1).valueOf(),
);
assert.notEqual(
  gasEventRevision(leak),
  gasEventRevision({ ...leak, description: "changed" }),
);
console.log(
  "PASS: incident replay, failed follow-up/re-repair, invalid chronology, effective hours and stale revision detection.",
);
const combined = event("VISIT", 2, "REPAIRED");
assert.equal(
  replayGasIncident([combined]).repairedAt?.valueOf(),
  at(2).valueOf(),
);
assert.equal(replayGasIncident([combined]).verifiedAt, null);
assert.equal(
  replayGasIncident([
    combined,
    event("FOLLOWUP", 4, "PASS", 24),
  ]).verifiedAt?.valueOf(),
  at(4).valueOf(),
);
assert.throws(() =>
  replayGasIncident([combined, event("FOLLOWUP", 3, "PASS", 23)]),
);
assert.equal(
  replayGasIncident([
    event("VISIT", 2, "CONFIRMED"),
    event("REPAIR", 3),
  ]).repairedAt?.valueOf(),
  at(3).valueOf(),
);
assert.throws(() => replayGasIncident([event("VISIT", 2, "NOT_CONFIRMED")]));
