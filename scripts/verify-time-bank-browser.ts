import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { attendanceHtmlFixture } from "./fixtures/attendance-html";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.TIME_BANK_TEST_URL || "http://localhost:3026";
async function main() {
  const db = getPrisma(), tag = "bank-browser-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departmentIds: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    async function user(suffix: string, role: "ADMIN" | "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const admin = await user("admin", "ADMIN"), head = await user("head", "TICKET"), member = await user("member", "BASIC"), foreign = await user("foreign", "TICKET");
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departmentIds.push(department.id);
    const other = await db.department.create({ data: { name: tag + "other", nameKey: tag + "other", responsibleId: foreign.id } }); departmentIds.push(other.id);
    const code = "QA" + randomBytes(5).toString("hex").toUpperCase();
    await db.user.update({ where: { id: member.id }, data: { departmentId: department.id, attendanceCode: code } });
    await db.user.update({ where: { id: foreign.id }, data: { departmentId: other.id } });
    async function login(userId: string) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const token = randomBytes(32).toString("hex");
      await db.session.create({ data: { userId, token, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]); return context;
    }
    const headContext = await login(head.id), page = await headContext.newPage();
    const errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const url = `/departamentos/horas?pessoa=${member.id}&from=2026-12-05&to=2026-12-11&vista=todos`;
    const action = (command: string) => page.locator("form").filter({ has: page.locator(`input[name="command"][value="${command}"]`) });
    await page.goto(base + url);
    assert(!await page.getByText(foreign.name, { exact: true }).count());
    await page.getByText("Configuração e ajustes", { exact: true }).click();
    await action("lunch").locator('[name="lunchMinutes"]').selectOption("30");
    const lunchSaved = page.waitForResponse((response: { request(): { method(): string }; url(): string }) => response.request().method() === "POST" && response.url().includes("/departamentos/horas"));
    await action("lunch").getByRole("button", { name: "Guardar pausa", exact: true }).click();
    await lunchSaved;
    assert.equal((await db.timeBankProfile.findUniqueOrThrow({ where: { userId: member.id } })).lunchMinutes, 30);
    await page.getByText("Importar ficheiros iTIME", { exact: true }).click();
    const header = ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."];
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[code + " - " + member.name], header,
      ["05-12-2026", "08:00", "08:05"], ["07-12-2026", "08:00", "12:00", "12:30", "16:40"], ["09-12-2026", "08:00", "12:00"], ["10-12-2026", "08:00", "12:00", "12:30", "16:30", "19:00", "19:05"], ["11-12-2026", "08:00", "14:00", null, null, null, null, null, null, null, "01:00"]]), "Sheet1");
    const htm = process.argv.includes("--htm");
    const movements = process.argv.includes("--movements");
    assert((await action("preview").locator('[name="files"]').getAttribute("accept"))?.includes(".htm"));
    const sourceRows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Sheet1, { header: 1, defval: null });
    const ignoredCode = "QA" + randomBytes(5).toString("hex").toUpperCase();
    const html = htm ? attendanceHtmlFixture([{ code, name: member.name, days: sourceRows.slice(2).map(row => ({ date: String(row[0]).replaceAll("-", "/"), punches: row.slice(1, 9).map(v => String(v ?? "")), justified: String(row[10] ?? "") })) }, { code: ignoredCode, name: "Former colleague", days: [{ date: "07/12/2026", punches: ["08:00", "12:00"] }] }]) : "";
    const flatBook = XLSX.utils.book_new();
    if (movements) XLSX.utils.book_append_sheet(flatBook, XLSX.utils.aoa_to_sheet([["iTIMEweb - Movimentos"], ["NÚMERO", "NOME", "DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "TEMPO PRESENTE", "OBS."], ...sourceRows.slice(2).map(row => [code, member.name, String(row[0]).split("-").reverse().join("-"), ...row.slice(1, 9), "99:00", row[10] ? "Férias" : ""]), [ignoredCode, "Former colleague", "2026-12-07", "08:00", "12:00", null, null, null, null, null, null, "99:00", ""]]), "Sheet1");
    await action("preview").locator('[name="files"]').setInputFiles({ name: htm ? "attendance-test.htm" : "attendance-test.xlsx", mimeType: htm ? "text/html" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: htm ? Buffer.from(html, "utf8") : XLSX.write(movements ? flatBook : workbook, { type: "buffer", bookType: "xlsx" }) });
    await action("preview").getByRole("button", { name: "Pré-visualizar importação", exact: true }).click();
    await page.getByRole("heading", { name: "Pré-visualização · 5 dias", exact: true }).waitFor();
    if (htm || movements) await page.getByRole("status").filter({ hasText: `Números: ${ignoredCode}.` }).waitFor();
    await action("confirm").locator('[name="confirmed"]').check();
    await action("confirm").getByRole("button", { name: "Confirmar importação", exact: true }).click();
    await page.getByText(/5 dia\(s\) importado\(s\):/).waitFor();
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, 15);
    await page.getByRole("link", { name: "Por validar", exact: true }).click();
    await page.locator('nav[aria-label="Vista dos dias"] a[aria-current="page"]').filter({ hasText: "Por validar" }).waitFor();
    assert.equal(await page.locator('[data-testid^="bank-day-"]').count(), 2);
    await page.getByRole("link", { name: "Todos os dias", exact: true }).click();
    await page.locator('nav[aria-label="Vista dos dias"] a[aria-current="page"]').filter({ hasText: "Todos os dias" }).waitFor();
    for (const day of ["2026-12-05", "2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11"]) {
      const row = page.getByTestId("bank-day-" + day);
      await row.getByText("Rever / corrigir dia", { exact: true }).click();
      if (day === "2026-12-09" || day === "2026-12-11") await row.locator('[name="morningOnly"]').check();
      if (day === "2026-12-11") {
        if (movements) { await row.locator('[name="fullExemption"]').uncheck(); await row.locator('[name="justified"]').fill("01:00"); }
        assert.equal(await row.locator('[name="justified"]').inputValue(), "01:00");
      }
      if (day === "2026-12-10") await row.locator('[name="returned2"]').check();
      await row.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click();
      await row.getByText(["2026-12-09", "2026-12-11"].includes(day) ? "Por aprovar" : "Automático", { exact: true }).waitFor();
    }
    for (const day of ["2026-12-09", "2026-12-11"]) await page.getByRole("checkbox", { name: "Aprovar " + day, exact: true }).check();
    await action("approve").locator('[name="confirmed"]').check();
    await action("approve").getByRole("button", { name: "Aprovar dias selecionados", exact: true }).click();
    await page.getByTestId("bank-day-2026-12-09").getByText("Aprovado", { exact: true }).waitFor();
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, -280);
    await page.getByTestId("bank-available").filter({ hasText: "Por apurar" }).waitFor();
    const adminContext = await login(admin.id), adminPage = await adminContext.newPage();
    adminPage.on("pageerror", (e: Error) => errors.push(e.message));
    await adminPage.goto(base + url); await adminPage.getByText("Configuração e ajustes", { exact: true }).click();
    const opening = adminPage.locator("form").filter({ has: adminPage.locator('input[name="command"][value="opening"]') });
    await opening.locator('[name="amount"]').fill("05:00"); await opening.locator('[name="through"]').fill("2026-12-04"); await opening.locator('[name="reason"]').fill("QA initial balance"); await opening.locator('[name="confirmed"]').check();
    await opening.getByRole("button", { name: "Guardar saldo anterior", exact: true }).click();
    await adminPage.getByTestId("bank-available").filter({ hasText: "0h 20m" }).waitFor();
    await page.goto(base + url); await page.getByText("Configuração e ajustes", { exact: true }).click();
    await action("adjust").locator('[name="amount"]').fill("-00:20"); await action("adjust").locator('[name="reason"]').fill("QA compensation"); await action("adjust").locator('[name="confirmed"]').check();
    await action("adjust").getByRole("button", { name: "Aprovar ajuste", exact: true }).click();
    await page.getByTestId("bank-available").filter({ hasText: "0h 00m" }).waitFor();
    const memberContext = await login(member.id), personal = await memberContext.newPage();
    personal.on("pageerror", (e: Error) => errors.push(e.message));
    await personal.goto(base + "/banco-horas?pessoa=" + foreign.id);
    await personal.getByTestId("bank-available").filter({ hasText: "0h 00m" }).waitFor();
    assert(!await personal.getByText("Configuração e ajustes", { exact: true }).count());
    assert(!(await personal.content()).includes(foreign.name));
    await personal.goto(base + "/acessos"); assert(!personal.url().includes("/acessos"));
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await page.goto(base + url);
      await page.screenshot({ path: `outputs/time-bank-team-${width}.png`, fullPage: false });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Team overflow ${width}`);
      await personal.setViewportSize({ width, height: 1000 }); await personal.goto(base + "/banco-horas");
      await personal.screenshot({ path: `outputs/time-bank-personal-${width}.png`, fullPage: false });
      assert(await personal.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Personal overflow ${width}`);
    }
    assert.deepEqual(errors, []);
    console.log("PASS: browser XLSX upload/preview, persisted confirmation feedback, lunch, morning and return review, positive/negative approval, opening balance, compensation, BASIC self-only view, unchanged access restrictions and desktop/tablet/mobile. Only fixtures changed; no notifications sent.");
  } finally {
    await browser.close();
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } }); await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.session.deleteMany({ where: { userId: { in: ids } } }); await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } }); await db.department.deleteMany({ where: { id: { in: departmentIds } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
