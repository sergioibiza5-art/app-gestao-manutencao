import assert from "node:assert/strict";
import { test } from "node:test";
import { canManageCommunication, communicationNumber, communicationRolePathAllowed, managerTicketTransition, requesterTicketTransition } from "./communication-tickets";
import { coordinatorPathAllowed } from "./coordinator-access";
import { employeeHome } from "./employee-day";
import { canVerifyCleaning, canRecordDailyMaintenance } from "./daily-maintenance";

test("Communication management is explicit and does not expand coordinator permissions", () => {
  for (const role of ["ADMIN", "COMMUNICATION"]) assert(canManageCommunication({ role, productionCoordinator: false }));
  for (const role of ["BASIC", "MANAGER", "HSA", "SGQ", "TICKET", "USER", "VIEWER"]) assert(!canManageCommunication({ role, productionCoordinator: false }));
  assert(!canManageCommunication({ role: "ADMIN", productionCoordinator: true }));
  assert.equal(employeeHome("COMMUNICATION"), "/imagem-comunicacao");
  assert.equal(employeeHome("BASIC"), "/imagem-comunicacao/novo");
  assert(!canVerifyCleaning({ role: "BASIC", cleaningVerifier: true }));
  assert(!canRecordDailyMaintenance("BASIC"));
  assert(!canVerifyCleaning({ role: "COMMUNICATION", cleaningVerifier: true }));
  assert(!canRecordDailyMaintenance("COMMUNICATION"));
});

test("Communication routes are restricted while all coordinators may submit requests", () => {
  for (const path of ["/", "/login", "/alterar-password", "/imagem-comunicacao", "/imagem-comunicacao/novo", "/imagem-comunicacao/a", "/api/imagem-comunicacao/notificacoes"]) assert(communicationRolePathAllowed(path), path);
  for (const path of ["/inventario", "/tickets", "/producao", "/acessos", "/hsa", "/imagem-comunicacao-other"]) assert(!communicationRolePathAllowed(path), path);
  for (const path of ["/imagem-comunicacao", "/imagem-comunicacao/novo", "/api/imagem-comunicacao/notificacoes"]) assert(coordinatorPathAllowed(path), path);
});

test("Requester lifecycle does not permit staff transitions", () => {
  for (const [from, to] of [["OPEN", "CANCELED"], ["RESOLVED", "CLOSED"], ["RESOLVED", "OPEN"], ["CLOSED", "OPEN"]]) assert(requesterTicketTransition(from, to));
  for (const [from, to] of [["OPEN", "RESOLVED"], ["OPEN", "CLOSED"], ["IN_PROGRESS", "RESOLVED"], ["WAITING", "CANCELED"], ["CANCELED", "OPEN"]]) assert(!requesterTicketTransition(from, to));
  assert.equal(communicationNumber(23), "IC-00023");
  assert(!managerTicketTransition("CLOSED", "IN_PROGRESS"));
  assert(!managerTicketTransition("CANCELED", "RESOLVED"));
  assert(!managerTicketTransition("RESOLVED", "WAITING"));
  assert(managerTicketTransition("CANCELED", "OPEN"));
  assert(managerTicketTransition("OPEN", "IN_PROGRESS"));
  assert(managerTicketTransition("RESOLVED", "CLOSED"));
});
