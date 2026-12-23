import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import type { UserRole } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { efentoKeyHash, receiveEfentoSnapshot } from "@/lib/efento-service";
import { sampleHistory, type EnvironmentalHistory } from "@/lib/environmental-history";
import { canAccessEnvironmental } from "@/lib/environmental-access";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url), { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.env.EFENTO_TEST_URL || "http://localhost:3001";
async function main() {
  const db = getPrisma(), tag = "QA HISTORY " + randomBytes(5).toString("hex");
  const userIds: string[] = [], tokens: string[] = [];
  let gatewayId: string | undefined, browser;
  try {
    const source = Array.from({ length: 10000 }, (_, i) => ({ timestamp: i, value: i === 1234 ? 999 : i === 4321 ? -999 : 0 }));
    const samples = sampleHistory(source);
    assert(samples.length <= 1200 && samples.some(point => point.value === 999) && samples.some(point => point.value === -999));
    assert.deepEqual(samples.map(point => point.timestamp), samples.map(point => point.timestamp).sort((a, b) => a - b));
    const gateway = await db.environmentalGateway.create({ data: { name: tag, keyHash: efentoKeyHash(tag) } }); gatewayId = gateway.id;
    const serialT = "AA" + randomBytes(5).toString("hex").toUpperCase(), serialP = "BB" + randomBytes(5).toString("hex").toUpperCase();
    const now = Math.floor(Date.now() / 1000);
    for (const [i, age] of [1800, 1740, 1680, 600, 540, 480].entries()) {
      await receiveEfentoSnapshot(gateway.id, { sensors: [
        { i: serialT, n: tag + " sala", d: String(now - age), o: "60", m: [{ t: "1", v: String(20 + i / 10), e: null }, { t: "2", v: String(50 + i), e: null }] },
        { i: serialP, n: tag + " par", d: String(now - age), o: "60", m: [{ t: "4", v: String(i === 0 ? 0 : -i), e: null }] },
      ] });
    }
    const temp = await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { gatewayId_serial: { gatewayId, serial: serialT } } });
    const pressure = await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { gatewayId_serial: { gatewayId, serial: serialP } } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const roles: Array<{ role: UserRole; productionCoordinator: boolean; environmentalAccess: boolean }> = [
      { role: "ADMIN", productionCoordinator: false, environmentalAccess: false },
      { role: "SGQ", productionCoordinator: false, environmentalAccess: false },
      { role: "USER", productionCoordinator: true, environmentalAccess: false },
      { role: "USER", productionCoordinator: false, environmentalAccess: true },
      { role: "MANAGER", productionCoordinator: false, environmentalAccess: true },
      { role: "USER", productionCoordinator: false, environmentalAccess: false },
      { role: "VIEWER", productionCoordinator: false, environmentalAccess: false },
      { role: "MANAGER", productionCoordinator: false, environmentalAccess: false },
      { role: "HSA", productionCoordinator: false, environmentalAccess: false },
      { role: "BASIC", productionCoordinator: false, environmentalAccess: false },
    ];
    mkdirSync("outputs/efento", { recursive: true });
    for (const [index, access] of roles.entries()) {
      const user = await db.user.create({ data: { name: `${tag} ${index}`, email: "", password: tag, ...access } }); userIds.push(user.id);
      const token = randomBytes(32).toString("hex"); tokens.push(token);
      await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 900000) } });
      const context: Awaited<ReturnType<typeof browser.newContext>> = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
      const query = new URLSearchParams({ sensorId: temp.id, from: new Date((now - 3600) * 1000).toISOString(), to: new Date(now * 1000).toISOString() });
      const response = await context.request.get(`${base}/api/ambiental/history?${query}`, { maxRedirects: 0 });
      if (!canAccessEnvironmental(access)) { assert([307, 401, 403].includes(response.status()), `Denied ${access.role}: ${response.status()}`); await context.close(); continue; }
      assert.equal(response.status(), 200);
      const result = await response.json() as EnvironmentalHistory;
      assert.equal(result.count, 12); assert.equal(result.series.length, 2);
      assert.equal(result.series[0].min, 20); assert.equal(result.series[0].max, 20.5);
      assert(result.series.every(series => series.points.some(point => point.value === null)));
      const page: Awaited<ReturnType<typeof context.newPage>> = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error: Error) => errors.push(error.message));
      await page.goto(`${base}/ambiental?days=1#efento-live`, { waitUntil: "networkidle" });
      assert(await page.getByRole("heading", { name: "Filtros", exact: true }).count());
      assert(await page.getByRole("link", { name: /Ambiental/ }).first().isVisible());
      await page.getByTestId(`efento-reading-${temp.id}`).getByRole("button").click();
      const dialog = page.getByRole("dialog", { name: `Histórico · ${tag} sala`, exact: true });
      await dialog.getByTestId("history-chart-TEMPERATURE").waitFor();
      assert.equal(await dialog.locator(".recharts-line-curve").count(), 2);
      assert(await dialog.getByTestId("history-chart-HUMIDITY").isVisible());
      if (index === 0) {
        await dialog.screenshot({ path: "outputs/efento/history-desktop.png" });
        await page.setViewportSize({ width: 390, height: 844 });
        await dialog.screenshot({ path: "outputs/efento/history-mobile.png" });
        assert(await dialog.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth));
        await page.getByRole("button", { name: "Fechar histórico", exact: true }).click();
        await page.getByTestId(`efento-reading-${pressure.id}`).getByRole("button").click();
        await page.getByTestId("history-chart-PRESSURE").waitFor();
        const pressureResponse = await context.request.get(`${base}/api/ambiental/history?${new URLSearchParams({ ...Object.fromEntries(query), sensorId: pressure.id })}`);
        const pressureResult = await pressureResponse.json() as EnvironmentalHistory;
        assert.equal(pressureResult.series[0].min, -5); assert.equal(pressureResult.series[0].max, 0);
        await page.getByRole("button", { name: "Fechar histórico", exact: true }).click();
        const bad = await context.request.get(`${base}/api/ambiental/history?${new URLSearchParams({ ...Object.fromEntries(query), from: "bad" })}`);
        assert.equal(bad.status(), 400);
        const empty = await context.request.get(`${base}/api/ambiental/history?${new URLSearchParams({ ...Object.fromEntries(query), from: "2000-01-01T00:00:00Z", to: "2000-01-02T00:00:00Z" })}`);
        assert.equal((await empty.json()).count, 0);
      } else await page.keyboard.press("Escape");
      assert.deepEqual(errors, []); await context.close();
    }
    const guest = await browser.newContext();
    assert([401, 403].includes((await guest.request.get(`${base}/api/ambiental/history`)).status())); await guest.close();
    console.log("PASS: history channels, zero/negative pressure, gaps, sampling extrema, empty/invalid periods, role access, desktop/mobile charts. Only disposable QA fixtures changed.");
  } finally {
    if (browser) await browser.close();
    await db.session.deleteMany({ where: { token: { in: tokens } } });
    if (gatewayId) { await db.environmentalImport.deleteMany({ where: { fileHash: { startsWith: `efento:${gatewayId}:` } } }); await db.environmentalGateway.delete({ where: { id: gatewayId } }); }
    await db.user.deleteMany({ where: { id: { in: userIds } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
