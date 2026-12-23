import test from "node:test";
import assert from "node:assert/strict";
import { parseEfentoSnapshot, suggestedEfentoZone, efentoReading, efentoUnmappedZone } from "./efento";
const now = new Date("2026-12-23T16:30:00Z"), sensor = { i: "282C02423E09", n: "AC1", d: String(now.getTime() / 1000), o: "60", m: [{ t: "1", v: "19.3", e: null }, { t: "2", v: "56", e: null }] };
test("Gateway payload maps exact units and UTC timestamp", () => {
  const [parsed] = parseEfentoSnapshot({ sensors: [sensor] }, now);
  assert.equal(parsed.timestamp.toISOString(), now.toISOString()); assert.equal(suggestedEfentoZone(parsed), "AC1");
  assert.deepEqual(parsed.values.map(v => v.type), ["TEMPERATURE", "HUMIDITY"]);
  assert.equal(efentoReading(parsed, parsed.values[0], "AC1")?.value, "19.30");
});
test("Pressure zero is valid, negative values retain their sign, no guessed pressure direction", () => {
  const [parsed] = parseEfentoSnapshot({ sensors: [{ ...sensor, n: "A - VEST - SP1", m: [{ t: "4", v: "0", e: null }] }] }, now);
  assert.equal(suggestedEfentoZone(parsed), null);
  assert.equal(efentoReading(parsed, parsed.values[0], null)?.zone, efentoUnmappedZone);
  assert.equal(efentoReading(parsed, parsed.values[0], null)?.value, "0.00");
  assert.equal(efentoReading(parsed, { type: "PRESSURE", value: -7.5, error: false }, null)?.value, "-7.50");
});
test("Missing and errored measurements never become zero", () => {
  for (const channel of [{ t: "1", v: null, e: null }, { t: "1", v: "", e: null }, { t: "1", v: "19.3", e: "error" }]) {
    const [parsed] = parseEfentoSnapshot({ sensors: [{ ...sensor, m: [channel] }] }, now);
    assert.equal(parsed.values[0].value, null); assert.equal(efentoReading(parsed, parsed.values[0], null), null);
  }
});
test("Malformed, duplicated, oversized and future readings are rejected", () => {
  assert.throws(() => parseEfentoSnapshot({ sensors: [sensor, sensor] }, now));
  assert.throws(() => parseEfentoSnapshot({ sensors: [{ ...sensor, d: "9999999999" }] }, now));
  assert.throws(() => parseEfentoSnapshot({ sensors: [{ ...sensor, m: [{ t: "2", v: "101" }] }] }, now));
  assert.throws(() => parseEfentoSnapshot({ sensors: Array(129).fill(sensor) }, now));
  assert.throws(() => parseEfentoSnapshot({ sensors: [{ ...sensor, m: [{ t: "1", v: "not a number" }] }] }, now));
});
