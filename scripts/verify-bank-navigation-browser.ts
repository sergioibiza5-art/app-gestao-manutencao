import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1215-218-0_26.1215.218.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.TIME_BANK_TEST_URL || "http://localhost:3000";
async function main() {
  const db = getPrisma(), token = randomBytes(32).toString("hex");
  let browser;
  try {
    const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN", active: true, productionCoordinator: false } });
    await db.session.create({ data: { token, userId: admin.id, expiresAt: new Date(Date.now() + 900000) } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    const overview = base + "/departamentos/horas?from=2026-01-01&to=2026-11-30";
    async function validationVisible() {
      await page.waitForURL(/#bank-validation$/);
      await page.waitForFunction(() => {
        const r = document.getElementById("bank-validation")?.getBoundingClientRect();
        return r && r.top >= 0 && r.top < window.innerHeight / 2;
      });
      assert.equal(await page.locator("#bank-person-settings").getAttribute("open"), null);
      assert.equal(await page.locator("#bank-team").count(), 0);
      const query = new URL(page.url()).searchParams;
      assert.equal(await page.locator('select[name="pessoa"]').inputValue(), query.get("pessoa"), "The employee filter must match the open statement");
      assert.equal(await page.locator('#bank-filters input[name="from"]').inputValue(), query.get("from"));
      assert.equal(await page.locator('#bank-filters input[name="to"]').inputValue(), query.get("to"));
    }
    await page.goto(overview, { waitUntil: "networkidle" });
    assert.equal(await page.locator("#bank-validation").count(), 0);
    assert.equal(await page.locator('select[name="pessoa"]').inputValue(), "");
    const action = page.getByRole("link", { name: "Ana Maria Sousa", exact: true });
    await action.click(); await validationVisible();
    await page.getByRole("link", { name: "Todos os dias", exact: true }).click(); await validationVisible();
    await page.getByRole("link", { name: "Seguinte", exact: true }).click(); await validationVisible();
    assert.equal(new URL(page.url()).searchParams.get("page"), "2");
    await page.getByRole("link", { name: "Alterar consulta", exact: true }).click();
    await page.locator('select[name="pessoa"]').selectOption({ label: "Susana Pereira" });
    await page.getByRole("button", { name: "Consultar", exact: true }).click(); await validationVisible();
    assert((await page.locator("#bank-validation").innerText()).includes("Susana Pereira"));
    await page.getByRole("link", { name: "Alterar consulta", exact: true }).click();
    await page.locator('#bank-filters input[name="from"]').fill("2026-02-01");
    await page.locator('#bank-filters input[name="to"]').fill("2026-11-29");
    await page.getByRole("button", { name: "Consultar", exact: true }).click(); await validationVisible();
    await page.locator("#bank-person-settings > summary").click();
    assert(await page.getByRole("button", { name: "Guardar horário habitual", exact: true }).isVisible());
    await page.locator("#bank-person-settings > summary").click();
    await page.getByRole("link", { name: "Voltar à equipa", exact: true }).click();
    await page.waitForURL(/#bank-team$/);
    assert.equal(await page.locator('select[name="pessoa"]').inputValue(), "");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: "Validar horas de Ana Maria Sousa", exact: true }).click(); await validationVisible();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    mkdirSync("outputs/bank-navigation", { recursive: true });
    await page.screenshot({ path: "outputs/bank-navigation/mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("#bank-validation").evaluate((el: HTMLElement) => el.scrollIntoView());
    await page.screenshot({ path: "outputs/bank-navigation/desktop.png" });
    assert.deepEqual(errors, []);
    console.log("PASS: direct validation, tabs, pagination, employee/period filters, return to team, collapsed settings, mobile layout. No attendance or balances changed.");
  } finally {
    if (browser) await browser.close();
    await db.session.deleteMany({ where: { token } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
