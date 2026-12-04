import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.PORTAL_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(), tag = "portal-brand-qa-" + randomBytes(5).toString("hex");
  const user = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: randomBytes(32).toString("hex") } });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + "/login");
      await page.getByRole("heading", { name: "Portal Oasipor", exact: true }).waitFor();
      assert.equal(await page.title(), "Portal Oasipor");
      assert.equal(await page.getByText("Casa SGQ", { exact: true }).count(), 0);
      await page.screenshot({ path: `outputs/portal-login-${width}.png`, fullPage: false });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    const manifest = await context.request.get(base + "/manifest.webmanifest");
    const data = await manifest.json();
    assert.equal(data.name, "Portal Oasipor");
    assert.equal(data.short_name, "Oasipor");
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base);
      await page.getByRole("link", { name: "Portal Oasipor", exact: true }).waitFor();
      await page.getByText("Resumo diário das operações", { exact: true }).waitFor();
      assert.equal(await page.title(), "Portal Oasipor");
      assert.equal(await page.getByRole("link", { name: "Gestão de manutenção", exact: true }).count(), 0);
      assert.equal(await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute("content"), "Portal Oasipor");
      await page.screenshot({ path: `outputs/portal-dashboard-${width}.png`, fullPage: false });
    }
    assert.deepEqual(errors, []);
    console.log("PASS: portal branding on login, header, dashboard, browser title and PWA; desktop/mobile screenshots. No operational records changed or notifications sent.");
  } finally {
    await browser.close();
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
