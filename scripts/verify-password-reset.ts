import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.AUTH_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(), tag = "reset-qa-" + randomBytes(5).toString("hex");
  const ids: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const admin = await db.user.create({ data: { name: `${tag}-admin`, role: "ADMIN", email: "", password: hashPassword(randomBytes(24).toString("hex")) } });
    ids.push(admin.id);
    const username = "ResetQA" + randomBytes(5).toString("hex");
    const target = await db.user.create({ data: { name: `${tag}-target`, role: "SGQ", username, email: `${tag.toUpperCase()}@Example.test`, password: hashPassword(randomBytes(24).toString("hex")), pin: hashPassword("old-pin"), mustChangePassword: false } });
    ids.push(target.id);
    const oldToken = randomBytes(32).toString("hex");
    await db.session.create({ data: { token: oldToken, userId: target.id, expiresAt: new Date(Date.now() + 3600000) } });
    const ctx = await browser.newContext(), page = await ctx.newPage();
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: admin.id, expiresAt: new Date(Date.now() + 3600000) } });
    await ctx.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    await page.goto(base + "/acessos");
    const reset = page.locator("form").filter({ has: page.locator(`input[name="id"][value="${target.id}"]`) }).filter({ has: page.getByRole("button", { name: "Repor palavra-passe temporária", exact: true }) });
    await reset.getByRole("button", { name: "Repor palavra-passe temporária", exact: true }).click();
    await page.waitForURL(/sucesso=reset/);
    const after = await db.user.findUniqueOrThrow({ where: { id: target.id } });
    const temporary = "Manutencao-Temporaria1!";
    assert(verifyPassword(temporary, after.password));
    assert(after.mustChangePassword);
    assert.equal(after.pin, null);
    assert.equal(await db.session.count({ where: { token: oldToken } }), 0);
    const staleContext = await browser.newContext();
    await staleContext.addCookies([{ name: "casa_sgq_session", value: oldToken, url: base }]);
    const stalePage = await staleContext.newPage();
    await stalePage.goto(base + "/funcionario");
    await stalePage.waitForURL(/\/login$/);
    await stalePage.getByRole("button", { name: "Entrar", exact: true }).waitFor();
    await staleContext.close();
    async function login(identifier: string, password: string, success: boolean, change = true) {
      const context = await browser.newContext(), loginPage = await context.newPage();
      await loginPage.goto(base + "/login");
      await loginPage.locator('[name="credential"]').fill(identifier);
      await loginPage.locator('[name="password"]').fill(password);
      await loginPage.getByRole("button", { name: "Entrar", exact: true }).click();
      await loginPage.waitForURL(success ? (change ? /\/alterar-password$/ : /\/funcionario$/) : /\/login\?erro=credenciais/);
      return { context, page: loginPage };
    }
    for (const identifier of [username.toLowerCase(), username.toUpperCase(), target.email.toLowerCase()]) {
      const attempt = await login(identifier, temporary, true);
      await attempt.context.close();
    }
    const wrong = await login(username, "incorrect-password", false);
    await wrong.context.close();
    const personal = `Personal-${randomBytes(20).toString("hex")}!`;
    const change = await login(username, temporary, true);
    await change.page.locator('[name="password"]').fill(personal);
    await change.page.locator('[name="confirmation"]').fill(personal);
    await change.page.getByRole("button", { name: "Guardar e entrar", exact: true }).click();
    await change.page.waitForURL(/\/funcionario$/);
    const changed = await db.user.findUniqueOrThrow({ where: { id: target.id } });
    assert.equal(changed.mustChangePassword, false);
    assert(verifyPassword(personal, changed.password));
    assert(!verifyPassword(temporary, changed.password));
    await change.context.close();
    const old = await login(username.toLowerCase(), temporary, false);
    await old.context.close();
    const current = await login(username.toUpperCase(), personal, true, false);
    await current.context.close();
    await page.goto(base + "/acessos");
    const newUser = page.locator("form").filter({ has: page.locator('select[name="role"]') }).first();
    await newUser.locator('[name="name"]').fill(`${tag}-rejected`);
    await newUser.locator('[name="username"]').fill(username.toLowerCase());
    await newUser.locator('[name="role"]').selectOption("SGQ");
    await Promise.all([
      page.waitForResponse((response: { request: () => { method: () => string }; url: () => string }) => response.request().method() === "POST" && response.url().includes("/acessos")),
      newUser.getByRole("button", { name: "Guardar utilizador", exact: true }).click(),
    ]);
    await page.waitForURL(/\/acessos\?erro=/);
    assert.equal(await db.user.count({ where: { name: `${tag}-rejected` } }), 0);
    const updateAdmin = page.locator("form").filter({ has: page.locator(`input[name="id"][value="${admin.id}"]`) }).filter({ has: page.getByRole("button", { name: "Atualizar", exact: true }) });
    await updateAdmin.locator('[name="username"]').fill(username.toLowerCase());
    await Promise.all([
      page.waitForResponse((response: { request: () => { method: () => string }; url: () => string }) => response.request().method() === "POST" && response.url().includes("/acessos")),
      updateAdmin.getByRole("button", { name: "Atualizar", exact: true }).click(),
    ]);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: admin.id } })).username, null);
    await db.user.update({ where: { id: target.id }, data: { active: false } });
    const inactive = await login(username, personal, false);
    await inactive.context.close();
    await db.user.update({ where: { id: target.id }, data: { active: true } });
    const duplicate = await db.user.create({ data: { name: `${tag}-duplicate`, role: "SGQ", username: username.toLowerCase(), email: "", password: hashPassword(personal) } });
    ids.push(duplicate.id);
    const ambiguous = await login(username, personal, false);
    await ambiguous.context.close();
    console.log("PASS: UI reset, success feedback, session/PIN invalidation, mixed-case username/email login, mandatory personal password, invalid passwords and inactive/ambiguous accounts rejected. Only temporary fixtures changed; no real user password changed.");
  } finally {
    await browser.close();
    const fixtures = await db.user.findMany({ where: { name: { startsWith: tag } }, select: { id: true } });
    for (const fixture of fixtures) if (!ids.includes(fixture.id)) ids.push(fixture.id);
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
