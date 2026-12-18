import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1215-218-0_26.1215.218.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.TIME_BANK_TEST_URL || "https://app-gestao-manutencao.vercel.app";
async function main() {
  const db = getPrisma(), tag = "bank-no-work-qa-" + randomBytes(5).toString("hex"), ids: string[] = [];
  let departmentId: string | undefined, browser;
  try {
    const admin = await db.user.create({ data: { name: tag + "admin", role: "ADMIN", email: "", password: randomBytes(32).toString("hex") } }); ids.push(admin.id);
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: admin.id } }); departmentId = department.id;
    const member = await db.user.create({ data: { name: tag + "member", role: "BASIC", email: "", password: randomBytes(32).toString("hex"), attendanceCode: "QA" + randomBytes(5).toString("hex").toUpperCase(), departmentId } }); ids.push(member.id);
    await db.timeBankProfile.create({ data: { userId: member.id, openingMinutes: 0, openingThrough: "2025-12-31", workSchedules: [{ from: "2026-01-01", start: "07:00", end: "15:30" }] } });
    const day = "2026-12-17", original = await db.attendanceDay.create({ data: { userId: member.id, day, raw: { punches: [] }, rawHash: tag, sourceName: "QA partial absence", importId: tag, intervals: [], kind: "EXEMPT", justifiedMinutes: 240 } });
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: admin.id, expiresAt: new Date(Date.now() + 900000) } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
    const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const url = base + "/departamentos/horas?" + new URLSearchParams({ pessoa: member.id, from: day, to: day, vista: "todos" });
    await page.goto(url, { waitUntil: "networkidle" });
    let row = page.getByTestId(`bank-day-${day}`);
    await row.getByText("Rever / corrigir dia", { exact: true }).click();
    let form = row.locator('form:has(input[name="command"][value="review"])');
    assert((await form.innerText()).includes("Sem picagens normais"));
    await form.getByRole("checkbox", { name: "Confirmo que não trabalhou neste dia", exact: true }).check();
    assert((await form.locator("dl").innerText()).includes("-4h 00m"));
    mkdirSync("outputs/no-work-confirmation", { recursive: true });
    await form.screenshot({ path: "outputs/no-work-confirmation/desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await form.getByRole("checkbox", { name: "Confirmo que não trabalhou neste dia", exact: true }).scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: "outputs/no-work-confirmation/mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await form.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click();
    async function waitState(status: string, id = original.id) {
      for (let i = 0; i < 60; i++) { const d = await db.attendanceDay.findUniqueOrThrow({ where: { id } }); if (d.status === status) return d; await page.waitForTimeout(500); }
      throw new Error(`O dia não atingiu ${status}`);
    }
    const reviewed = await waitState("READY"); assert.equal(reviewed.noWorkConfirmed, true); assert.equal(reviewed.proposedMinutes, -240); assert.equal(reviewed.approvedMinutes, 0); assert.deepEqual(reviewed.raw, original.raw);
    await page.goto(url, { waitUntil: "networkidle" }); row = page.getByTestId(`bank-day-${day}`);
    await row.getByText("Rever / corrigir dia", { exact: true }).click(); form = row.locator('form:has(input[name="command"][value="review"])');
    assert(await form.getByRole("checkbox", { name: "Confirmo que não trabalhou neste dia", exact: true }).isChecked());
    await page.getByRole("checkbox", { name: `Aprovar ${day}`, exact: true }).check();
    const approval = page.locator("#approve-bank-days"); await approval.locator('[name="confirmed"]').check(); await approval.getByRole("button", { name: "Aprovar dias selecionados", exact: true }).click();
    const approved = await waitState("APPROVED"); assert.equal(approved.approvedMinutes, -240); assert.equal(approved.noWorkConfirmed, true);
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, -240);
    const audit = await db.timeBankEvent.findFirstOrThrow({ where: { dayId: original.id, action: "Dia revisto" } }); assert.equal((audit.after as { noWorkConfirmed: boolean }).noWorkConfirmed, true);
    const consultationDay = "2026-12-16", consultationIntervals = [{ start: "07:45", end: "08:45", returned: false }, { start: "13:00", end: "18:30", returned: false }];
    const consultation = await db.attendanceDay.create({ data: { userId: member.id, day: consultationDay, raw: { punches: ["07:45", "08:45", "13:00", "18:30"] }, rawHash: tag, sourceName: "QA consultation", importId: tag, intervals: consultationIntervals, kind: "EXEMPT", justifiedMinutes: 120, lunchMinutes: 30, lunchAfter: 0, scheduleStart: "07:00", scheduleEnd: "15:30", approvedAt: new Date(), approvedById: admin.id, approvedByName: admin.name } });
    const consultationUrl = base + "/departamentos/horas?" + new URLSearchParams({ pessoa: member.id, from: consultationDay, to: consultationDay, vista: "todos" });
    await page.goto(consultationUrl, { waitUntil: "networkidle" }); row = page.getByTestId(`bank-day-${consultationDay}`);
    await row.getByText("Rever / corrigir dia", { exact: true }).click(); form = row.locator('form:has(input[name="command"][value="review"])');
    assert.equal(await form.locator("dl > div").filter({ hasText: "Tempo efetivo" }).locator("dd").innerText(), "6h 30m");
    assert.equal(await form.locator("dl > div").filter({ hasText: "Horas justificadas" }).locator("dd").innerText(), "2h 00m");
    assert.equal(await form.locator("dl > div").filter({ hasText: "Trabalho exigido" }).locator("dd").innerText(), "6h 00m");
    assert.equal(await form.locator("dl > div").filter({ hasText: "Crédito proposto" }).locator("dd").innerText(), "0h 30m");
    assert(await form.getByRole("checkbox", { name: "Confirmo que não trabalhou neste dia", exact: true }).isDisabled());
    await form.screenshot({ path: "outputs/no-work-confirmation/consultation-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await form.locator("dl").scrollIntoViewIfNeeded(); assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: "outputs/no-work-confirmation/consultation-mobile.png" }); await page.setViewportSize({ width: 1440, height: 1000 });
    await form.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click();
    const reviewedConsultation = await waitState("READY", consultation.id); assert.equal(reviewedConsultation.proposedMinutes, 30); assert.equal(reviewedConsultation.approvedMinutes, 0); assert.deepEqual(reviewedConsultation.raw, consultation.raw);
    await page.goto(consultationUrl, { waitUntil: "networkidle" }); await page.getByRole("checkbox", { name: `Aprovar ${consultationDay}`, exact: true }).check();
    await page.locator('#approve-bank-days [name="confirmed"]').check(); await page.locator("#approve-bank-days").getByRole("button", { name: "Aprovar dias selecionados", exact: true }).click();
    const approvedConsultation = await waitState("APPROVED", consultation.id); assert.equal(approvedConsultation.approvedMinutes, 30);
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, -210);
    assert.deepEqual(errors, []);
    console.log("PASS: desktop/mobile no-work and consultation cases, persisted confirmation, -4h debit, 6h work target with 2h justified, +30m credit, explicit approval and unchanged source. Only fixtures changed.");
  } finally {
    if (browser) await browser.close();
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    if (departmentId) await db.department.delete({ where: { id: departmentId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
