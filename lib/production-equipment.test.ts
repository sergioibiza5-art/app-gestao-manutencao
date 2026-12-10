import assert from "node:assert/strict";
import { test } from "node:test";
import { productionEquipmentRevision } from "./production-equipment";
import { canConfigureProductionEquipment } from "./production";

test("Production equipment selection revision ignores ordering but detects changes", () => {
  const rows = [{ id: "a", productionEnabled: true }, { id: "b", productionEnabled: false }];
  assert.equal(productionEquipmentRevision(rows), productionEquipmentRevision([...rows].reverse()));
  assert.notEqual(productionEquipmentRevision(rows), productionEquipmentRevision([{ id: "a", productionEnabled: false }, rows[1]]));
  assert.notEqual(productionEquipmentRevision(rows), productionEquipmentRevision(rows.slice(0, 1)));
});
test("Only equipment editors or production coordinators configure equipment", () => {
  for (const role of ["ADMIN", "MANAGER", "SGQ", "HSA"]) assert(canConfigureProductionEquipment({ role, productionCoordinator: false }));
  for (const role of ["USER", "VIEWER", "TICKET", "BASIC", "COMMUNICATION"]) assert(!canConfigureProductionEquipment({ role, productionCoordinator: false }));
  assert(canConfigureProductionEquipment({ role: "TICKET", productionCoordinator: true }));
});
