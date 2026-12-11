import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { previewAttendance, confirmAttendance, recordBankPayment, adjustBank } from "@/lib/time-bank-service";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.TIME_BANK_TEST_URL || "http://localhost:3034";
async function main() {
  const db = getPrisma(), tag = "lunch-browser-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    async function user(suffix: string, role: "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const head = await user("head", "TICKET"), a = await user("a", "BASIC"), b = await user("b", "BASIC");
    const dept = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departments.push(dept.id);
    const book = XLSX.utils.book_new();
    for (const [i, p] of [a, b].entries()) {
      const code = "QA" + randomBytes(5).toString("hex").toUpperCase();
      await db.user.update({ where: { id: p.id }, data: { departmentId: dept.id, attendanceCode: code } });
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[code + " - " + p.name], ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."], ...["05-01-2026", "02-02-2026", "03-02-2026"].map(d => [d, "08:00", "12:00", "12:30", "16:30"])]), "Person" + i);
    }
    const preview = await previewAttendance(head, [{ name: "lunch.xlsx", bytes: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) }], "2026-01-01", "2026-02-28"); await confirmAttendance(head, preview.id);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }), token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: head.id, expiresAt: new Date(Date.now() + 3600000) } }); await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const url = (id: string) => base + "/departamentos/horas?" + new URLSearchParams({ pessoa: id, from: "2026-01-01", to: "2026-02-28" });
    const lunch = () => page.locator("form").filter({ has: page.locator('input[name="command"][value="lunch"]') });
    async function saveLunch(minutes: string) {
      await lunch().getByLabel("Pausa desde 01/02/2026").selectOption(minutes);
      assert(await lunch().locator('[name="applyExisting"]').isChecked());
      const saved = page.waitForResponse((r: { request(): { method(): string }; url(): string }) => r.request().method() === "POST" && r.url().includes("/departamentos/horas"));
      await lunch().getByRole("button", { name: "Guardar pausa", exact: true }).click(); await saved;
    }
    await page.goto(url(a.id)); await page.getByText("Janeiro de 2026: 1 hora.", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Pausa por definir", exact: true }).click();
    await page.locator('nav[aria-label="Vista dos dias"] a[aria-current="page"]').filter({ hasText: "Pausa por definir" }).waitFor();
    assert.equal(await page.locator('[data-testid^="bank-day-"]').count(), 2);
    assert.equal(await lunch().getByLabel("Pausa desde 01/02/2026").inputValue(), "");
    await saveLunch("30");
    assert.equal((await db.timeBankProfile.findUniqueOrThrow({ where: { userId: a.id } })).lunchMinutes, 30);
    await page.goto(url(b.id)); await saveLunch("60");
    const rows = await db.attendanceDay.findMany({ where: { userId: { in: [a.id, b.id] } } });
    assert(rows.filter(r => r.day.startsWith("2026-01")).every(r => r.lunchMinutes === 60));
    assert(rows.filter(r => r.userId === a.id && r.day.startsWith("2026-02")).every(r => r.lunchMinutes === 30));
    assert(rows.filter(r => r.userId === b.id && r.day.startsWith("2026-02")).every(r => r.lunchMinutes === 60));
    await page.goto(url(a.id)); assert.equal(await lunch().getByLabel("Pausa desde 01/02/2026").inputValue(), "30");
    const january = page.getByTestId("bank-day-2026-01-05"); await january.getByText("Rever / corrigir dia", { exact: true }).click();
    const fixed = january.getByLabel("Pausa de almoço prevista", { exact: true }); assert.equal(await fixed.inputValue(), "1 hora · janeiro de 2026"); assert(await fixed.evaluate((node: HTMLInputElement) => node.readOnly));
    await january.getByRole("button", { name: "Guardar revisão do dia", exact: true }).click(); await january.getByText("Por aprovar", { exact: true }).waitFor();
    assert.equal((await db.attendanceDay.findFirstOrThrow({ where: { userId: a.id, day: "2026-01-05" } })).lunchMinutes, 60);
    for (const width of [1440, 820, 390]) { await page.setViewportSize({ width, height: 1000 }); await page.locator("#bank-lunch").scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-lunch-${width}.png` }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); }
    assert.deepEqual(errors, []); assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 0);
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByText("Configuração e ajustes", { exact: true }).click();
    const payment = page.locator("form").filter({ has: page.locator('input[name="command"][value="payment"]') });
    await payment.locator('[name="day"]').fill("2026-03-31"); await payment.locator('[name="amount"]').fill("09:30"); await payment.locator('[name="reason"]').fill("QA vencimento");
    const paymentId = await payment.locator('[name="requestId"]').inputValue();
    await payment.getByRole("button", { name: "Registar horas pagas", exact: true }).click();
    assert.equal(await db.timeBankMovement.count({ where: { userId: a.id } }), 0);
    await payment.locator('[name="confirmed"]').check();
    for (const width of [1440, 390]) { await page.setViewportSize({ width, height: 1000 }); await payment.scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-payment-${width}.png` }); }
    await payment.getByRole("button", { name: "Registar horas pagas", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Horas pagas registadas e descontadas" }).waitFor();
    assert.equal(await payment.locator('[name="amount"]').inputValue(), ""); assert(!await payment.locator('[name="confirmed"]').isChecked());
    assert.notEqual(await payment.locator('[name="requestId"]').inputValue(), paymentId);
    await recordBankPayment(head, a.id, "2026-03-31", "09:30", "QA vencimento", paymentId);
    await assert.rejects(() => adjustBank(head, a.id, "2026-03-31", "-09:30", "Pagamento de horas: QA vencimento", paymentId), /já foi utilizado/);
    await assert.rejects(() => recordBankPayment(b, a.id, "2026-03-31", "01:00", "QA denied", paymentId), /fora do teu departamento/);
    await assert.rejects(() => recordBankPayment(head, a.id, "2026-03-31", "-01:00", "QA negative", paymentId), /positiva/);
    await assert.rejects(() => recordBankPayment(head, a.id, "2026-03-31", "09:30", "QA vencimento", paymentId, "another-department"), /departamento do colaborador mudou/);
    const movements = await db.timeBankMovement.findMany({ where: { userId: { in: ids } } });
    assert.equal(movements.length, 1); assert.equal(movements[0].kind, "PAYMENT"); assert.equal(movements[0].minutes, -570);
    assert.equal(await db.attendanceDay.count({ where: { userId: { in: ids } } }), 6);
    assert.deepEqual(errors, []);
    console.log("PASS: separate lunch configuration queue, personal lunch/date policy, responsive UI, payment confirmation/debit, cleared fields, idempotency, scoped permissions and preserved attendance. Fixtures only.");
  } finally {
    await browser.close(); await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } }); await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.session.deleteMany({ where: { userId: { in: ids } } }); await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departments } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
