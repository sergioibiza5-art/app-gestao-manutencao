import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { efentoKeyHash, receiveEfentoSnapshot } from "@/lib/efento-service";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url), { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.env.EFENTO_TEST_URL || "http://localhost:3001";
async function main() {
  const db = getPrisma(), tag = "QA EFENTO " + randomBytes(5).toString("hex"), serial = "AA" + randomBytes(5).toString("hex").toUpperCase(), token = randomBytes(32).toString("hex");
  let gatewayId: string | undefined, userId: string | undefined, browser;
  try {
    const user = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: tag } }); userId = user.id;
    const gateway = await db.environmentalGateway.create({ data: { name: tag, keyHash: efentoKeyHash(tag) } }); gatewayId = gateway.id;
    await receiveEfentoSnapshot(gateway.id, { sensors: [{ i: serial, n: tag, d: String(Math.floor(Date.now() / 1000)), o: "300", m: [{ t: "4", v: "0", e: null }] }] });
    const sensor = await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { gatewayId_serial: { gatewayId, serial } } });
    await db.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + 900000) } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
    const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(base + "/ambiental?days=1#efento-live", { waitUntil: "networkidle" });
    const panel = page.getByRole("region", { name: "Sensores Efento", exact: true });
    const gatewayPanel = panel.getByTestId(`efento-gateway-${gateway.id}`);
    const row = gatewayPanel.getByTestId(`efento-reading-${sensor.id}`);
    assert((await row.innerText()).includes("0 Pa")); assert((await row.innerText()).includes("A receber"));
    assert.equal(await gatewayPanel.getByRole("combobox").count(), 0);
    await gatewayPanel.getByRole("button", { name: "Associações", exact: true }).click();
    const popup = page.locator(`#efento-associations-${gateway.id}`);
    const association = popup.getByTestId(`efento-association-${sensor.id}`);
    await association.getByRole("combobox").selectOption("AC1-SP1");
    await association.getByRole("button", { name: `Guardar associação de ${tag}`, exact: true }).click();
    for (let i = 0; i < 30; i++) { const current = await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { id: sensor.id } }); if (current.zone === "AC1-SP1") break; await page.waitForTimeout(500); }
    assert.equal((await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { id: sensor.id } })).zone, "AC1-SP1");
    assert.equal((await db.environmentalReading.findFirstOrThrow({ where: { sensor: `EFENTO:${serial}` } })).zone, "AC1-SP1");
    if (await popup.getAttribute("open") !== null) await popup.getByRole("button", { name: "Fechar", exact: true }).click();
    mkdirSync("outputs/efento", { recursive: true }); await panel.screenshot({ path: "outputs/efento/desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await gatewayPanel.getByRole("button", { name: "Associações", exact: true }).click();
    assert(await association.getByRole("combobox").isVisible());
    await popup.getByRole("button", { name: "Fechar", exact: true }).click();
    await page.screenshot({ path: "outputs/efento/mobile.png" });
    if (!await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)) console.log(await page.evaluate(() => Array.from(document.querySelectorAll("main > *, main input, main select, main section")).filter(el => el.getBoundingClientRect().right > window.innerWidth + 2).slice(0, 15).map(el => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width }))));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: "outputs/efento/mobile.png" });
    assert.deepEqual(errors, []); console.log("PASS: live values including zero, pending association, authorized mapping with historical backfill, desktop/mobile. Only QA fixtures changed.");
  } finally {
    if (browser) await browser.close(); await db.session.deleteMany({ where: { token } });
    if (gatewayId) { await db.environmentalImport.deleteMany({ where: { fileHash: { startsWith: `efento:${gatewayId}:` } } }); await db.environmentalGateway.delete({ where: { id: gatewayId } }); }
    if (userId) await db.user.delete({ where: { id: userId } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
