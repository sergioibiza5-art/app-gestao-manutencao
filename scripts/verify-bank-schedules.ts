import { loadEnvConfig } from "@next/env";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { configureBank, configureBankSchedule, previewAttendance, confirmAttendance, reviewBankDay } from "@/lib/time-bank-service";
import { readIntervals, readWorkSchedules } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "schedule-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  let browser: { close(): Promise<void> } | undefined;
  try {
    async function user(suffix: string, role: "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const head = await user("head", "TICKET"), member = await user("member", "TICKET"), stranger = await user("stranger", "BASIC");
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departments.push(department.id);
    const code = "QA" + randomBytes(5).toString("hex").toUpperCase(); await db.user.update({ where: { id: member.id }, data: { departmentId: department.id, attendanceCode: code } });
    await configureBank(head, member.id, 0, "lunch", { lunchMinutes: 60, reason: "QA lunch" });
    const profile = () => db.timeBankProfile.findUniqueOrThrow({ where: { userId: member.id } });
    const day = (date: string) => db.attendanceDay.findUniqueOrThrow({ where: { userId_day: { userId: member.id, day: date } } });
    async function source(rows: string[][]) {
      const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[code + " - " + member.name], ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."], ...rows]), "Sheet1");
      const p = await previewAttendance(head, [{ name: "schedules.xlsx", bytes: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) }], "2026-01-01", "2026-04-30"); await confirmAttendance(head, p.id);
    }
    await source([["02-02-2026", "08:09", "12:00", "13:00", "16:51"], ["03-02-2026", "07:51", "12:00", "13:00", "17:09"], ["04-02-2026", "09:09", "12:00", "13:00", "17:51"], ["05-02-2026", "09:10", "12:00", "13:00", "17:50"]]);
    const original = await day("2026-02-02"), approved = await day("2026-02-03"); assert.equal(original.proposedMinutes, -18); assert.equal(approved.approvedMinutes, 18);
    let exception = await day("2026-02-05");
    await reviewBankDay(head, exception.id, exception.revision, { intervals: readIntervals(exception.intervals), kind: "NORMAL", morningOnly: false, lunchMinutes: 60, lunchAfter: 0, notes: "QA exception", reason: "QA override", scheduleOverride: true, scheduleStart: "09:00", scheduleEnd: "18:00" }); exception = await day(exception.day);
    const settings = { from: "2026-02-01", start: "08:00", end: "17:00", applyExisting: true, reason: "QA habitual" };
    await assert.rejects(() => configureBankSchedule(stranger, member.id, 1, settings), /fora do teu departamento/);
    await assert.rejects(() => configureBankSchedule(member, member.id, 1, settings), /fora do teu departamento/);
    if (process.env.TIME_BANK_TEST_URL) {
      const require = createRequire(import.meta.url);
      const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
      const instance = await chromium.launch({ channel: "msedge", headless: true }); browser = instance;
      const base = process.env.TIME_BANK_TEST_URL, token = randomBytes(32).toString("hex"); await db.session.create({ data: { token, userId: head.id, expiresAt: new Date(Date.now() + 3600000) } });
      const context = await instance.newContext({ viewport: { width: 1440, height: 1000 } }); await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
      const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
      await page.goto(base + "/departamentos/horas?" + new URLSearchParams({ pessoa: member.id, from: "2026-02-01", to: "2026-04-30", vista: "todos" }));
      const form = page.locator("#bank-schedule form");
      await form.getByLabel("Válido a partir de").fill("2026-02-01"); await form.getByLabel("Entrada habitual").fill("08:00"); await form.getByLabel("Saída habitual").fill("17:00");
      await form.getByRole("button", { name: "Guardar horário habitual", exact: true }).click();
      await form.getByRole("status").filter({ hasText: "Horário guardado" }).waitFor();
      const row = page.getByTestId("bank-day-2026-02-04"); await row.getByText("Rever / corrigir dia", { exact: true }).click();
      await row.getByLabel("Horário diferente apenas neste dia", { exact: true }).check();
      await row.getByLabel("Entrada prevista neste dia").fill("09:00"); await row.getByLabel("Saída prevista neste dia").fill("18:00");
      for (const width of [1440, 820, 390]) { await page.setViewportSize({ width, height: 1000 }); await row.getByText("Horário previsto neste dia", { exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-schedule-day-${width}.png` }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); }
      await row.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click();
      await row.getByText("Automático", { exact: true }).waitFor(); assert.equal((await day("2026-02-04")).scheduleStart, "09:00");
      for (const width of [1440, 390]) { await page.setViewportSize({ width, height: 1000 }); await page.locator("#bank-schedule").scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-schedule-profile-${width}.png` }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); }
      const personalToken = randomBytes(32).toString("hex"); await db.session.create({ data: { token: personalToken, userId: member.id, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: personalToken, url: base }]);
      await page.goto(base + "/banco-horas?from=2026-02-01&to=2026-04-30"); await page.getByRole("heading", { name: "Horário habitual de " + member.name, exact: true }).waitFor(); assert.equal(await page.getByRole("button", { name: "Guardar horário habitual", exact: true }).count(), 0); assert.deepEqual(errors, []);
    } else await configureBankSchedule(head, member.id, (await profile()).revision, settings);
    assert.equal((await day(original.day)).proposedMinutes, 0); assert.equal((await day(original.day)).status, "APPROVED");
    assert.deepEqual((await day(original.day)).intervals, original.intervals); assert.deepEqual((await day(original.day)).raw, original.raw);
    assert.deepEqual(await day(approved.day), approved); assert.deepEqual(await day(exception.day), exception);
    await assert.rejects(() => configureBankSchedule(head, member.id, 1, settings), /mudou noutra janela/);
    await configureBankSchedule(head, member.id, (await profile()).revision, { ...settings, from: "2026-03-01", start: "09:00", end: "18:00" });
    const history = readWorkSchedules((await profile()).workSchedules); assert.equal(history.length, 2);
    await source([["06-02-2026", "08:09", "12:00", "13:00", "16:51"], ["02-03-2026", "09:09", "12:00", "13:00", "17:51"], ["05-01-2026", "08:09", "12:00", "13:00", "16:51"]]);
    assert.equal((await day("2026-02-06")).proposedMinutes, 0); assert.equal((await day("2026-02-06")).scheduleStart, "08:00");
    assert.equal((await day("2026-03-02")).proposedMinutes, 0); assert.equal((await day("2026-03-02")).scheduleStart, "09:00");
    assert.equal((await day("2026-01-05")).scheduleStart, null); assert.equal((await day("2026-01-05")).lunchMinutes, 60);
    await db.timeBankMovement.create({ data: { userId: member.id, day: "2026-03-31", kind: "PAYMENT", minutes: -60, reason: "QA paid", actorId: head.id, actorName: head.name, requestId: randomUUID() } });
    await configureBankSchedule(head, member.id, (await profile()).revision, { ...settings, start: "08:30", end: "17:30" });
    assert.deepEqual(await day(approved.day), approved); assert.deepEqual(await day(exception.day), exception);
    assert.equal((await db.timeBankMovement.findFirstOrThrow({ where: { userId: member.id, kind: "PAYMENT" } })).minutes, -60);
    console.log("PASS: dated habitual schedules, symmetric grace, day overrides, scoped permissions, concurrency, new imports, preserved original punches/approved days/exceptions/payments, personal read-only view. Fixtures only.");
  } finally {
    await browser?.close(); await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } }); await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } }); await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } }); await db.department.deleteMany({ where: { id: { in: departments } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
