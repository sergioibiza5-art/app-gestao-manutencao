import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { readIntervals } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "lunch-selection-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departmentIds: string[] = [];
  let browser: { close(): Promise<void> } | undefined;
  try {
    const base = process.env.TIME_BANK_TEST_URL;
    assert(base, "Define TIME_BANK_TEST_URL para testar a gravação pela interface.");
    async function user(suffix: string) { const result = await db.user.create({ data: { name: tag + suffix, role: "TICKET", email: "", password: randomBytes(32).toString("hex") } }); ids.push(result.id); return result; }
    const head = await user("head"), member = await user("member");
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departmentIds.push(department.id);
    await db.user.update({ where: { id: member.id }, data: { departmentId: department.id, attendanceCode: "QA" + randomBytes(5).toString("hex") } });
    await db.timeBankProfile.create({ data: { userId: member.id, lunchMinutes: 60, workSchedules: [{ from: "2026-11-01", start: "08:00", end: "17:00" }] } });
    const intervals = [{ start: "06:59", end: "07:06", returned: false }, { start: "07:48", end: "13:15", returned: false }, { start: "14:15", end: "17:14", returned: false }];
    const raw = { punches: ["06:59", "07:06", "07:48", "13:15", "14:15", "17:14", "", ""] };
    const day = await db.attendanceDay.create({ data: { userId: member.id, day: "2026-11-16", raw, rawHash: tag, intervals, sourceName: "QA lunch selection", importId: tag, lunchMinutes: 60, lunchAfter: null, scheduleStart: "08:00", scheduleEnd: "17:00", calculation: { error: "Seleciona a pausa que corresponde ao almoço." } } });
    const token = randomBytes(32).toString("hex"); await db.session.create({ data: { token, userId: head.id, expiresAt: new Date(Date.now() + 3600000) } });
    const require = createRequire(import.meta.url);
    const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1210-742-0_26.1210.742.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
    const instance = await chromium.launch({ channel: "msedge", headless: true }); browser = instance;
    const context = await instance.newContext({ viewport: { width: 1440, height: 1000 } }); await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const url = base + "/departamentos/horas?" + new URLSearchParams({ pessoa: member.id, from: day.day, to: day.day, vista: "todos" });
    await page.goto(url, { waitUntil: "networkidle" });
    const row = page.getByTestId("bank-day-2026-11-16"); await row.getByText("Rever / corrigir dia", { exact: true }).click();
    const form = row.locator('form:has(input[name="command"][value="review"])');
    const lunch = form.locator('select[name="lunchAfter"]');
    await lunch.waitFor();
    assert.equal(await lunch.locator("option").count(), 3);
    await lunch.selectOption({ label: "Entre períodos 2 e 3 · 13:15–14:15" }); assert.equal(await lunch.inputValue(), "1");
    await form.locator('[name="returned0"]').check();
    assert.equal(await lunch.inputValue(), "0"); assert.equal(await lunch.locator("option").count(), 2);
    assert.equal(await form.getByText("Seleciona a pausa que corresponde ao almoço.", { exact: true }).count(), 0);
    await form.locator('[name="returned0"]').uncheck(); assert.equal(await lunch.inputValue(), "1");
    await form.locator('[name="returned0"]').check(); assert.equal(await lunch.inputValue(), "0");
    await form.getByLabel("Saída 2", { exact: true }).fill("13:16"); assert.equal(await lunch.inputValue(), "0");
    await form.getByLabel("Saída 2", { exact: true }).fill("13:15");
    for (const width of [1440, 390]) { await page.setViewportSize({ width, height: 1000 }); await lunch.scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-lunch-selection-${width}.png` }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); }
    await form.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click();
    await row.getByText("Automático", { exact: true }).waitFor();
    const saved = await db.attendanceDay.findUniqueOrThrow({ where: { id: day.id } });
    assert.equal(saved.lunchAfter, 0); assert.equal(saved.approvedMinutes, 21); assert.equal(saved.status, "APPROVED"); assert(readIntervals(saved.intervals)[0].returned); assert.deepEqual(saved.raw, raw);
    assert.equal((saved.calculation as { consideredIntervals: { start: string }[] }).consideredIntervals[1].start, "08:00");
    await page.goto(url, { waitUntil: "networkidle" });
    await row.getByText("Rever / corrigir dia", { exact: true }).click();
    assert.equal(await row.locator('select[name="lunchAfter"]').inputValue(), "0");
    assert.equal(await row.getByText("Seleciona a pausa que corresponde ao almoço.", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: real period/time lunch labels, empty/extra rows excluded, physical lunch retained when toggling extras/editing times, persisted selection and calculation after save/reload, desktop/mobile layout. Fixtures only.");
  } finally {
    await browser?.close();
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } }); await db.session.deleteMany({ where: { userId: { in: ids } } }); await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departmentIds } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
