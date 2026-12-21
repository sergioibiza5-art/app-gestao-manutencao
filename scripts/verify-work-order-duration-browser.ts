import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.env.WORK_ORDER_TEST_URL || "http://localhost:3001";
async function main() {
  const db = getPrisma(), tag = "qa-op-duration-" + randomBytes(5).toString("hex"), token = randomBytes(32).toString("hex");
  let userId: string | undefined, equipmentId: string | undefined, orderId: string | undefined, browser;
  try {
    const user = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: tag } }); userId = user.id;
    const equipment = await db.equipment.create({ data: { name: tag, code: tag, category: "QA" } }); equipmentId = equipment.id;
    const order = await db.workOrder.create({ data: { sequence: -randomBytes(3).readUIntBE(0, 3) - 1, number: tag, title: tag, equipmentId, status: "DONE", openedAt: new Date("2026-11-27T07:30:00Z"), startedAt: new Date("2026-11-27T07:31:00Z"), closedAt: new Date("2026-11-27T07:59:00Z"), totalWorkSeconds: 12240 } }); orderId = order.id;
    await db.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + 900000) } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "America/New_York" });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
    const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const url = `${base}/manutencao/ops/${order.id}`;
    await page.goto(url, { waitUntil: "networkidle" });
    let panel = page.locator("details").filter({ has: page.locator("summary", { hasText: "Corrigir datas e duração da OP" }) });
    await panel.locator("summary").click();
    let form = panel.locator("form");
    const hours = form.getByLabel("Horas", { exact: true }), minutes = form.getByLabel("Minutos", { exact: true });
    assert.equal(await hours.inputValue(), "3"); assert.equal(await minutes.inputValue(), "24");
    await form.getByLabel("Fechada em", { exact: true }).fill("2026-11-27T07:58");
    await form.getByLabel("Fechada em", { exact: true }).fill("2026-11-27T07:59");
    assert.equal(await hours.inputValue(), "0"); assert.equal(await minutes.inputValue(), "28");
    await form.getByLabel("Iniciada em", { exact: true }).fill("2026-11-27T08:00");
    await form.getByRole("alert").waitFor();
    assert.equal(await hours.inputValue(), "");
    assert.equal(await form.getByLabel("Fechada em", { exact: true }).evaluate((el: HTMLInputElement) => el.checkValidity()), false);
    await form.getByLabel("Iniciada em", { exact: true }).fill("2026-11-27T23:40");
    await form.getByLabel("Fechada em", { exact: true }).fill("2026-11-28T01:15");
    assert.equal(await hours.inputValue(), "1"); assert.equal(await minutes.inputValue(), "35");
    await form.getByLabel("Fechada em", { exact: true }).fill("");
    assert.equal(await minutes.inputValue(), "");
    await form.getByLabel("Fechada em", { exact: true }).fill("2026-11-28T01:15");
    mkdirSync("outputs/work-order-duration", { recursive: true });
    await form.screenshot({ path: "outputs/work-order-duration/desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await hours.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await form.screenshot({ path: "outputs/work-order-duration/mobile.png" });
    await minutes.fill("5");
    await form.locator('[name="correctionNotes"]').fill("QA manual duration override");
    await form.getByRole("button", { name: "Guardar correção", exact: true }).click();
    let saved = order;
    for (let i = 0; i < 50; i++) { saved = await db.workOrder.findUniqueOrThrow({ where: { id: order.id } }); if (saved.totalWorkSeconds === 3900) break; await page.waitForTimeout(500); }
    assert.equal(saved.totalWorkSeconds, 3900); assert(saved.notes?.includes("QA manual duration override"));
    assert.equal(saved.startedAt?.toISOString(), "2026-11-27T23:40:00.000Z");
    assert.equal(saved.closedAt?.toISOString(), "2026-11-28T01:15:00.000Z");
    await page.goto(url, { waitUntil: "networkidle" });
    panel = page.locator("details").filter({ has: page.locator("summary", { hasText: "Corrigir datas e duração da OP" }) });
    await panel.locator("summary").click(); form = panel.locator("form");
    assert.equal(await form.getByLabel("Horas", { exact: true }).inputValue(), "1");
    assert.equal(await form.getByLabel("Minutos", { exact: true }).inputValue(), "5");
    assert.deepEqual(errors, []);
    console.log("PASS: automatic duration, screenshot 28m example, invalid/missing dates, overnight, editable duration saved and reloaded, desktop/mobile, Lisbon time with non-Lisbon browser. Only QA fixtures changed.");
  } finally {
    if (browser) await browser.close();
    await db.session.deleteMany({ where: { token } });
    if (orderId) await db.workOrder.delete({ where: { id: orderId } });
    if (equipmentId) await db.equipment.delete({ where: { id: equipmentId } });
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
