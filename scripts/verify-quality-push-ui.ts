import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.PRODUCTION_TEST_URL || "http://localhost:3020";

async function main() {
  const db = getPrisma(), tag = `push-ui-qa-${randomBytes(4).toString("hex")}`;
  let userId = "";
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const user = await db.user.create({ data: { name: tag, username: tag, email: "", role: "SGQ", qualityExecutor: true, productionCoordinator: true } }); userId = user.id;
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + 3600000) } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage();
    const errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(`${base}/producao`);
    const toggle = page.getByRole("button", { name: /Ativar alertas neste dispositivo|Configura as chaves VAPID/ });
    await toggle.waitFor();
    const title = await toggle.getAttribute("title");
    if (base.startsWith("https://app-gestao-manutencao.vercel.app")) assert.equal(title, "Ativar alertas neste dispositivo", "Production VAPID keys must be configured on server and client.");
    assert.equal(await page.locator('nav a[href="/acessos"], nav a[href="/inventario"], nav a[href="/calibracao"]').count(), 0);
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await toggle.isVisible(), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.screenshot({ path: `outputs/quality-push-header-${width}.png`, fullPage: true });
    }
    assert.deepEqual(errors, []);
    console.log(`PASS: authorized SGQ coordinator can activate notifications; module restrictions remain; desktop/tablet/mobile header fits. Push readiness: ${title}. No permission granted or real notification sent.`);
  } finally {
    await browser.close();
    if (userId) { await db.session.deleteMany({ where: { userId } }); await db.user.delete({ where: { id: userId } }); }
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
