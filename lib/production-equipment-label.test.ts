import test from "node:test";
import assert from "node:assert/strict";
import { productionEquipmentLabel } from "./production";

test("manual production and equipment labels are consistent", () => {
  assert.equal(productionEquipmentLabel(null), "Produção manual");
  assert.equal(productionEquipmentLabel(null, true), "Produção manual");
  assert.equal(productionEquipmentLabel({ code: "MCC_1", name: "Campos" }), "MCC_1");
  assert.equal(productionEquipmentLabel({ code: "MCC_1", name: "Campos" }, true), "MCC_1 · Campos");
  assert.equal(productionEquipmentLabel({ code: null, name: "Campos" }), "Campos");
});
