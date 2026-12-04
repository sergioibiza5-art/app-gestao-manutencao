import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.COMMUNICATION_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(), tag = "basic-qa-" + randomBytes(5).toString("hex");
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const errors: string[] = [];
  async function session(id: string) {
    const context = await browser.newContext();
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: id, expiresAt: new Date(Date.now() + 3600000) } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage();
    page.on("pageerror", (error: Error) => errors.push(error.message));
    return { context, page };
  }
  try {
    const admin = await db.user.create({ data: { name: `${tag}-admin`, role: "ADMIN", email: "", password: randomBytes(32).toString("hex") } });
    const adminBrowser = await session(admin.id);
    await adminBrowser.page.goto(base + "/acessos");
    await adminBrowser.page.getByRole("heading", { name: "Utilizadores e acessos", exact: true }).waitFor();
    assert.equal(await adminBrowser.page.getByRole("heading", { name: /Registos? SGQ/ }).count(), 0);
    assert.equal(await adminBrowser.page.getByRole("button", { name: "Guardar registo SGQ", exact: true }).count(), 0);
    for (const width of [1440, 390]) {
      await adminBrowser.page.setViewportSize({ width, height: 1000 });
      await adminBrowser.page.screenshot({ path: `outputs/access-users-only-${width}.png`, fullPage: false });
      assert(await adminBrowser.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Access page overflow ${width}`);
    }
    await adminBrowser.page.setViewportSize({ width: 1440, height: 1000 });
    const create = adminBrowser.page.locator("form").filter({ has: adminBrowser.page.locator('select[name="role"]') }).first();
    await create.locator('[name="name"]').fill(`${tag}-base`);
    await create.locator('[name="username"]').fill(`${tag}-BASE`);
    await create.locator('[name="role"]').selectOption("BASIC");
    await create.getByRole("button", { name: "Guardar utilizador", exact: true }).click();
    let basic = await db.user.findUnique({ where: { username: `${tag}-base` } });
    for (let i = 0; !basic && i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 300));
      basic = await db.user.findUnique({ where: { username: `${tag}-base` } });
    }
    assert(basic);
    assert.equal(basic.role, "BASIC");
    assert(basic.mustChangePassword);
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(base + "/login");
    await page.locator('[name="credential"]').fill(`${tag}-BASE`);
    await page.locator('[name="password"]').fill("Manutencao-Temporaria1!");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/alterar-password$/);
    const password = `Personal-${randomBytes(12).toString("hex")}!`;
    await page.locator('[name="password"]').fill(password);
    await page.locator('[name="confirmation"]').fill(password);
    await page.getByRole("button", { name: "Guardar e entrar", exact: true }).click();
    await page.waitForURL(base + "/imagem-comunicacao/novo");
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: basic.id } })).mustChangePassword, false);
    for (const route of ["/inventario", "/equipamentos", "/tickets", "/producao", "/acessos", "/hsa", "/funcionario"]) {
      await page.goto(base + route);
      await page.waitForURL(base + "/imagem-comunicacao");
      assert.equal(await page.locator('nav a[href="/inventario"]').count(), 0);
    }
    await page.goto(base + "/imagem-comunicacao/novo");
    await page.locator('[name="subject"]').fill(tag);
    await page.locator('textarea[name="description"]').fill("Pedido de teste, sem envio.");
    await page.locator('[name="referenceUrl"]').fill("http://example.test/invalid");
    await page.getByRole("button", { name: "Criar ticket", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.locator('[name="subject"]').inputValue(), tag);
    assert.equal(await db.communicationTicket.count({ where: { requesterId: basic.id } }), 0);

    // Seed read fixtures directly: do not notify real communications staff.
    const own = await db.communicationTicket.create({ data: { requesterId: basic.id, requestKey: tag, subject: `${tag}-own`, description: "Consulta do proprio pedido.", status: "RESOLVED", resolution: "Resolvido.", events: { create: { actorId: admin.id, kind: "UPDATED", body: "Historico de resolucao." } } } });
    await page.goto(base + `/imagem-comunicacao/${own.id}`);
    await page.getByText("Historico de resolucao.", { exact: true }).waitFor();
    for (const name of ["Enviar mensagem", "Guardar alterações", "Confirmar resolução e fechar", "Reabrir ticket"]) assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0);
    const other = await db.user.create({ data: { name: `${tag}-other`, role: "USER", email: "", password: randomBytes(32).toString("hex") } });
    const foreign = await db.communicationTicket.create({ data: { requesterId: other.id, requestKey: tag, subject: `${tag}-foreign`, description: "Private." } });
    assert.equal((await page.goto(base + `/imagem-comunicacao/${foreign.id}`))?.status(), 404);

    // A role change must revoke actions even on a form opened before the change.
    const old = await session(other.id);
    await old.page.goto(base + `/imagem-comunicacao/${foreign.id}`);
    await db.user.update({ where: { id: other.id }, data: { role: "BASIC" } });
    await old.page.getByRole("button", { name: "Cancelar pedido", exact: true }).click();
    await old.page.getByRole("alert").waitFor();
    assert.equal((await db.communicationTicket.findUniqueOrThrow({ where: { id: foreign.id } })).status, "OPEN");
    const reply = old.page.locator("form").filter({ has: old.page.locator('[name="body"]') });
    await reply.locator('[name="body"]').fill("FORGED-BASIC-REPLY");
    await reply.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
    await reply.getByRole("alert").waitFor();
    assert.equal(await db.communicationTicketEvent.count({ where: { ticketId: foreign.id, body: "FORGED-BASIC-REPLY" } }), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: Admin creates BASIC profile; username-only login and mandatory password change; creation form available; unrelated modules and others' tickets blocked; own history read-only; stale-form mutations rejected. No notifications sent.");
  } finally {
    await browser.close();
    const users = await db.user.findMany({ where: { name: { startsWith: tag } }, select: { id: true } });
    const ids = users.map(user => user.id);
    await db.communicationTicketEvent.deleteMany({ where: { ticket: { requesterId: { in: ids } } } });
    await db.communicationTicket.deleteMany({ where: { requesterId: { in: ids } } });
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
