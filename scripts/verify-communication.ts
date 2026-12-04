import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import type { UserRole } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { queueCommunicationNotice, deliverCommunicationNotices } from "@/lib/communication-notifications";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.COMMUNICATION_TEST_URL || "http://localhost:3022";

async function main() {
  const db = getPrisma(), tag = "ic-qa-" + randomBytes(5).toString("hex");
  // Avoid notifying real communications staff while exercising the public create action.
  assert.equal(await db.user.count({ where: { role: "COMMUNICATION", active: true } }), 0, "Run on an isolated database once real communications staff exist.");
  const users: { id: string; role: UserRole; productionCoordinator: boolean }[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
  const errors: string[] = [];
  async function person(role: UserRole, coordinator = false) {
    const user = await db.user.create({ data: { name: `${tag}-${role}${coordinator ? "-coord" : ""}`, role, productionCoordinator: coordinator, password: randomBytes(32).toString("hex"), email: "" } });
    users.push(user);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    contexts.push(context);
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage();
    page.on("pageerror", (e: Error) => errors.push(e.message));
    return { user, context, page };
  }
  try {
    const staff = await person("COMMUNICATION"), requester = await person("TICKET"), outsider = await person("VIEWER");
    const create = async (actor: typeof requester, name: string) => {
      await actor.page.goto(base + "/imagem-comunicacao/novo");
      await actor.page.locator('[name="subject"]').fill(name);
      await actor.page.locator('textarea[name="description"]').fill("Pedido de teste <script> sem execucao HTML.");
      await actor.page.locator('[name="department"]').fill("QA");
      await actor.page.getByRole("button", { name: "Criar ticket", exact: true }).click();
      await actor.page.waitForURL(/\/imagem-comunicacao\/(?!novo)[^/?]+$/);
      return db.communicationTicket.findFirstOrThrow({ where: { requesterId: actor.user.id, subject: name } });
    };
    const first = await create(requester, tag + "-pedido");
    assert.equal(first.status, "OPEN");
    const other = await create(outsider, tag + "-privado");
    const notice = await db.notification.findFirstOrThrow({ where: { userId: staff.user.id, href: `/imagem-comunicacao/${first.id}` } });
    await staff.page.goto(base + "/imagem-comunicacao");
    await staff.page.getByTestId("communication-popup").waitFor();
    assert((await staff.page.getByTestId("communication-popup").innerText()).includes("Novo ticket"));
    await staff.page.getByRole("button", { name: "Dispensar todos os avisos de Imagem e Comunicação", exact: true }).click();
    await staff.page.getByTestId("communication-popup").waitFor({ state: "hidden" });
    assert.equal((await staff.page.locator('a[href="/inventario"]').count()), 0);
    await staff.page.goto(base + "/inventario");
    await staff.page.waitForURL(base + "/imagem-comunicacao");
    const staffApi = await staff.context.request.get(base + "/api/imagem-comunicacao/notificacoes");
    assert.equal(staffApi.status(), 200);
    assert(!(await staffApi.json()).notices.some((n: { id: string }) => n.id === notice.id));
    assert((await db.notification.findUniqueOrThrow({ where: { id: notice.id } })).readAt);
    const hidden = await requester.page.goto(base + `/imagem-comunicacao/${other.id}`);
    assert.equal(hidden?.status(), 404);
    await requester.page.goto(base + "/imagem-comunicacao?status=ALL");
    assert(!(await requester.page.locator("body").innerText()).includes(tag + "-privado"));

    await requester.page.goto(base + `/imagem-comunicacao/${first.id}`);
    const responseForm = requester.page.locator("form").filter({ has: requester.page.locator('[name="body"]') });
    await responseForm.locator('[name="id"]').evaluate((el: HTMLInputElement, id: string) => { el.value = id; }, other.id);
    await responseForm.locator('[name="body"]').fill("FORGED-PRIVATE-REPLY");
    await responseForm.getByRole("button", { name: "Enviar mensagem" }).click();
    await responseForm.getByRole("alert").waitFor();
    assert.equal(await db.communicationTicketEvent.count({ where: { ticketId: other.id, body: "FORGED-PRIVATE-REPLY" } }), 0);

    await requester.page.goto(base + `/imagem-comunicacao/${first.id}`);
    const cancel = requester.page.locator("form").filter({ has: requester.page.getByRole("button", { name: "Cancelar pedido" }) });
    await cancel.locator('[name="status"]').evaluate((el: HTMLInputElement) => { el.value = "RESOLVED"; });
    await cancel.getByRole("button", { name: "Cancelar pedido" }).click();
    await cancel.getByRole("alert").waitFor();
    assert.equal((await db.communicationTicket.findUniqueOrThrow({ where: { id: first.id } })).status, "OPEN");

    const url = base + `/imagem-comunicacao/${first.id}`;
    await staff.page.goto(url);
    let reply = staff.page.locator("form").filter({ has: staff.page.locator('[name="body"]') });
    await reply.locator('[name="body"]').fill("INTERNAL-SECRET-" + tag);
    await reply.locator('[name="internal"]').check();
    await reply.getByRole("button", { name: "Enviar mensagem" }).click();
    await staff.page.getByText("INTERNAL-SECRET-" + tag, { exact: true }).waitFor();
    await requester.page.goto(url);
    assert(!(await requester.page.content()).includes("INTERNAL-SECRET-" + tag));

    const manage = () => staff.page.locator("aside form").filter({ has: staff.page.locator('[name="status"]') });
    let management = manage();
    await management.locator('[name="status"]').selectOption("IN_PROGRESS");
    await management.locator('[name="assigneeId"]').selectOption(staff.user.id);
    await management.locator('[name="priority"]').selectOption("HIGH");
    await management.locator('[name="reason"]').fill("Trabalho iniciado.");
    await management.getByRole("button", { name: "Guardar alterações" }).click();
    await staff.page.getByText("Trabalho iniciado.", { exact: false }).waitFor();
    assert.equal((await db.communicationTicket.findUniqueOrThrow({ where: { id: first.id } })).status, "IN_PROGRESS");
    await staff.page.reload();
    await requester.page.goto(url);
    reply = requester.page.locator("form").filter({ has: requester.page.locator('[name="body"]') });
    await reply.locator('[name="body"]').fill("Informação adicional do requerente.");
    await reply.getByRole("button", { name: "Enviar mensagem" }).click();
    await requester.page.getByText("Informação adicional do requerente.", { exact: true }).waitFor();
    management = manage();
    await management.locator('[name="status"]').selectOption("WAITING");
    await management.locator('[name="reason"]').fill("Formulário antigo.");
    await management.getByRole("button", { name: "Guardar alterações" }).click();
    assert((await management.getByRole("alert").innerText()).includes("alterado entretanto"));
    await staff.page.reload();
    management = manage();
    await management.locator('[name="status"]').selectOption("CLOSED");
    await management.locator('[name="reason"]').fill("Tentativa de fecho antes de resolver.");
    await management.getByRole("button", { name: "Guardar alterações" }).click();
    await management.getByRole("alert").waitFor();
    assert.equal(await management.locator('[name="reason"]').inputValue(), "Tentativa de fecho antes de resolver.");

    await management.locator('[name="status"]').selectOption("RESOLVED");
    await management.locator('[name="reason"]').fill("Materiais entregues e pedido resolvido.");
    await management.getByRole("button", { name: "Guardar alterações" }).click();
    await staff.page.getByRole("heading", { name: "Resolução", exact: true }).waitFor();
    const resolved = await db.notification.findFirstOrThrow({ where: { userId: requester.user.id, href: `/imagem-comunicacao/${first.id}` }, include: { communicationNotice: true } });
    assert.equal(resolved.communicationNotice?.emailRequired, false);
    await requester.page.goto(url);
    await requester.page.getByTestId("communication-popup").waitFor();
    assert((await requester.page.getByTestId("communication-popup").innerText()).includes("Ticket resolvido"));
    await requester.page.getByRole("button", { name: "Dispensar todos os avisos de Imagem e Comunicação", exact: true }).click();
    await requester.page.getByTestId("communication-popup").waitFor({ state: "hidden" });
    await requester.page.getByRole("button", { name: "Confirmar resolução e fechar" }).click();
    await requester.page.getByText("Fechado", { exact: true }).first().waitFor();
    assert.equal((await db.communicationTicket.findUniqueOrThrow({ where: { id: first.id } })).status, "CLOSED");
    await requester.page.getByRole("button", { name: "Reabrir ticket", exact: true }).click();
    await requester.page.getByRole("button", { name: "Cancelar pedido", exact: true }).waitFor();

    // All existing profiles, including coordinators, can create a scoped request.
    for (const role of ["ADMIN", "MANAGER", "USER", "SGQ", "HSA"] as UserRole[]) {
      const actor = await person(role);
      const ticket = await create(actor, tag + "-" + role);
      assert.equal(ticket.requesterId, actor.user.id);
    }
    const coordinator = await person("TICKET", true);
    await create(coordinator, tag + "-coordinator");

    // Inject delivery transports: test emails and push routing without sending anything.
    await db.user.update({ where: { id: requester.user.id }, data: { email: `${tag}@example.test` } });
    const event = await db.$transaction(async tx => {
      const ticket = await tx.communicationTicket.update({ where: { id: first.id }, data: { status: "RESOLVED", resolution: "Resolvido no teste de entrega." } });
      const e = await tx.communicationTicketEvent.create({ data: { ticketId: first.id, actorId: staff.user.id, kind: "UPDATED", body: "Resolução de teste & <texto>." } });
      await queueCommunicationNotice(tx, ticket, e.id, "RESOLVED");
      return e;
    });
    const mails: string[] = [], pushes: string[] = [];
    const mail: Parameters<typeof deliverCommunicationNotices>[0] = {
      eventId: event.id,
      mail: async (to, _subject, html) => { mails.push(to); assert(html.includes("&amp; &lt;texto&gt;")); },
      push: async ids => { pushes.push(...ids); return { sent: ids.length, skipped: 0, disabled: 0 }; },
    };
    await deliverCommunicationNotices(mail);
    await deliverCommunicationNotices({ ...mail, now: new Date(Date.now() + 600000) });
    assert.deepEqual(mails, [`${tag}@example.test`]);
    assert.deepEqual(pushes, [requester.user.id]);
    await db.user.update({ where: { id: requester.user.id }, data: { email: "" } });

    await db.user.update({ where: { id: staff.user.id }, data: { role: "VIEWER" } });
    const formerStaff = await staff.context.request.get(base + "/api/imagem-comunicacao/notificacoes");
    assert.deepEqual((await formerStaff.json()).notices, []);
    await db.user.update({ where: { id: staff.user.id }, data: { role: "COMMUNICATION", email: `${tag}-staff@example.test` } });
    const entry = await db.$transaction(async tx => {
      const e = await tx.communicationTicketEvent.create({ data: { ticketId: other.id, actorId: outsider.user.id, kind: "CREATED", body: "Novo pedido de teste." } });
      await queueCommunicationNotice(tx, other, e.id, "NEW");
      return e;
    });
    const entryMails: string[] = [], entryPushes: string[] = [];
    const failMail = await deliverCommunicationNotices({ eventId: entry.id,
      mail: async () => { throw new Error("Simulated SMTP outage"); },
      push: async ids => { entryPushes.push(...ids); return { sent: ids.length, skipped: 0, disabled: 0 }; },
    });
    assert.equal(failMail.failed, 1);
    await deliverCommunicationNotices({ eventId: entry.id, now: new Date(Date.now() + 600000),
      mail: async (to, subject) => { entryMails.push(to); assert(subject.includes("Novo ticket")); },
      push: async () => { throw new Error("Push must not be repeated"); },
    });
    assert.deepEqual(entryMails, [`${tag}-staff@example.test`]);
    assert.deepEqual(entryPushes, [staff.user.id]);
    await db.user.update({ where: { id: staff.user.id }, data: { email: "" } });

    for (const width of [1440, 820, 390]) {
      await staff.page.setViewportSize({ width, height: 1000 });
      await staff.page.goto(base + "/imagem-comunicacao");
      await staff.page.screenshot({ path: `outputs/communication-list-${width}.png`, fullPage: false });
      assert(await staff.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `List overflow ${width}`);
      await staff.page.goto(url);
      await staff.page.screenshot({ path: `outputs/communication-detail-${width}.png`, fullPage: false });
      assert(await staff.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Detail overflow ${width}`);
    }
    const anon = await browser.newContext();
    const anonymous = await anon.request.get(base + "/api/imagem-comunicacao/notificacoes");
    assert.equal(anonymous.status(), 401);
    await anon.close();
    assert.deepEqual(errors, []);
    console.log("PASS: all profiles create tickets; I&C is restricted; private tickets and internal notes stay private; forged mutations blocked; state lifecycle; popup for new/resolved; injected email/push, deduplication; desktop/tablet/mobile. No real email or push sent.");
  } finally {
    await browser.close();
    const ids = users.map(u => u.id);
    const tickets = await db.communicationTicket.findMany({ where: { requesterId: { in: ids } }, select: { id: true } });
    const ticketIds = tickets.map(t => t.id);
    await db.notification.deleteMany({ where: { communicationNotice: { event: { ticketId: { in: ticketIds } } } } });
    await db.communicationTicketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await db.communicationTicket.deleteMany({ where: { id: { in: ticketIds } } });
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
