import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright",
);
const base = process.env.THEME_TEST_URL || "http://localhost:3022";

async function main() {
  const db = getPrisma();
  const tag = "theme-qa-" + randomBytes(5).toString("hex");
  const user = await db.user.create({
    data: { name: tag, role: "ADMIN", password: randomBytes(32).toString("hex"), email: "" },
  });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(`${base}/login`);
    const primary = await page.getByRole("button", { name: "Entrar", exact: true }).evaluate((button: Element) => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, foreground: style.color };
    });
    assert.equal(primary.background, "rgb(22, 117, 107)");
    assert.equal(primary.foreground, "rgb(255, 255, 255)");
    await page.screenshot({ path: "outputs/light-login.png", fullPage: true });
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    for (const route of ["/", "/equipamentos", "/manutencao", "/inventario", "/producao", "/hsa", "/acessos"]) {
      const response = await page.goto(base + route);
      assert.equal(response?.status(), 200, route);
      await page.locator("header").first().waitFor();
      const colors = await page.evaluate(() => {
        const body = getComputedStyle(document.body);
        const panel = document.querySelector(".glass-panel");
        return { background: body.backgroundColor, foreground: body.color, panel: panel && getComputedStyle(panel).backgroundColor, scheme: body.colorScheme };
      });
      assert.equal(colors.background, "rgb(243, 245, 247)");
      assert.equal(colors.foreground, "rgb(32, 42, 53)");
      assert.equal(colors.panel, "rgb(255, 255, 255)");
      assert.equal(colors.scheme, "light");
      const name = route === "/" ? "dashboard" : route.slice(1);
      await page.screenshot({ path: `outputs/light-${name}.png`, fullPage: false });
      console.log(`${route}: light background, white panels, dark text, HTTP 200`);
    }
    const equipment = await db.equipment.findFirst({ where: { hsaProfile: { isNot: null } }, select: { id: true } });
    if (equipment) {
      await page.goto(`${base}/hsa/gases/${equipment.id}`);
      await page.getByText("Sinalizar suspeita de fuga", { exact: true }).click();
      const form = page.locator("form").filter({ has: page.locator('[name="reportedAt"]') }).first();
      await form.locator('[name="location"]').fill("Teste visual, nao gravar");
      await form.locator('[name="location"]').focus();
      await page.screenshot({ path: "outputs/light-gas-form.png", fullPage: false });
      for (const width of [820, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.screenshot({ path: `outputs/light-gas-${width}.png`, fullPage: false });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Overflow at ${width}`);
      }
    }
    assert.deepEqual(errors, []);
    console.log("PASS: desktop/tablet/mobile, no browser errors. No operational records changed or email sent.");
  } finally {
    await browser.close();
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
