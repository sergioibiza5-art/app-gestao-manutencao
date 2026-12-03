import assert from "node:assert/strict";
import {
  gasCatalog,
  selectedGasPreset,
  initialGasPreset,
} from "@/lib/hsa-gas-catalog";
assert.deepEqual(
  gasCatalog.map((p) => [p.gas, p.gwp]),
  [
    ["R32", 675],
    ["R134a", 1430],
    ["R404A", 3922],
    ["R407C", 1774],
    ["R410A", 2088],
    ["R507A", 3985],
  ],
);
for (const preset of gasCatalog) {
  assert.equal(preset.annex, "I");
  assert.ok(preset.source.includes("https://"));
  assert.equal(selectedGasPreset(preset.gas), preset);
  assert.equal(
    initialGasPreset({
      ...preset,
      gwp: String(preset.gwp),
      gwpSource: preset.source,
    }),
    preset.gas,
  );
}
assert.equal(selectedGasPreset("MANUAL"), null);
assert.equal(selectedGasPreset(""), null);
assert.throws(() => selectedGasPreset("bad"));
assert.throws(() => selectedGasPreset("__proto__"));
const existing = {
  gas: "R410A",
  annex: "I",
  gwp: "2088",
  gwpSource: "Original manufacturer sheet",
};
assert.equal(initialGasPreset(existing), "MANUAL");
assert.equal(
  initialGasPreset({
    ...existing,
    gwpSource: gasCatalog.find((p) => p.gas === "R410A")!.source,
    gwp: "2087.5",
  }),
  "MANUAL",
);
assert.equal(
  initialGasPreset({ gas: "", annex: "UNKNOWN", gwp: "", gwpSource: "" }),
  "",
);
console.log(
  "PASS: six referenced presets; invalid selection rejected; existing manual data never silently replaced.",
);
