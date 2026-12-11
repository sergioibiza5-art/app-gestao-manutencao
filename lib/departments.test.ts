import test from "node:test";
import assert from "node:assert/strict";
import { attendanceCode, canAdminDepartments, departmentNameKey, isDepartmentPath } from "./departments";

test("only full admins may alter departments", () => {
  assert(canAdminDepartments({ role: "ADMIN", productionCoordinator: false }));
  for (const role of ["MANAGER", "SGQ", "HSA", "USER", "VIEWER", "TICKET", "COMMUNICATION", "BASIC"]) assert(!canAdminDepartments({ role, productionCoordinator: false }));
  assert(!canAdminDepartments({ role: "ADMIN", productionCoordinator: true }));
});
test("department names normalize whitespace and case without removing accents", () => {
  assert.equal(departmentNameKey("  Produção  "), departmentNameKey("PRODUÇÃO"));
  assert.equal(departmentNameKey("Imagem   e Comunicação"), "imagem e comunicação");
});
test("attendance codes are explicit, unique keys not inferred from names", () => {
  assert.equal(attendanceCode(" 25 "), "25");
  assert.equal(attendanceCode(" ab-01 "), "AB-01");
  assert.equal(attendanceCode("025"), "025");
  assert.equal(attendanceCode(" "), null);
  assert.throws(() => attendanceCode("25 Sérgio"));
  assert.throws(() => attendanceCode("x".repeat(41)));
});
test("department route exception cannot authorize unrelated modules", () => {
  assert(isDepartmentPath("/departamentos"));
  assert(isDepartmentPath("/departamentos/equipa"));
  assert(!isDepartmentPath("/departamentos-outro"));
  assert(!isDepartmentPath("/acessos"));
});
