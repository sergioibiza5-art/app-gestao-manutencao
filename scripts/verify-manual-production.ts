import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.PRODUCTION_TEST_URL || "http://localhost:3023";
async function main() {
  const db = getPrisma(), tag = "manual-production-qa-" + randomBytes(5).toString("hex");
  const users: string[] = [];
  let batchId: string | undefined;
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const admin = await db.user.create({ data: { name: tag, role: "ADMIN", productionCoordinator: true, email: "", password: randomBytes(32).toString("hex") } }); users.push(admin.id);
    const operator = await db.user.create({ data: { name: tag + "-operator", role: "TICKET", email: "", password: randomBytes(32).toString("hex") } }); users.push(operator.id);
    const sgq = await db.user.create({ data: { name: tag + "-sgq", role: "SGQ", qualityExecutor: true, email: "", password: randomBytes(32).toString("hex") } }); users.push(sgq.id);
    async function login(userId: string) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const token = randomBytes(32).toString("hex");
      await db.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
      return context;
    }
    const adminContext = await login(admin.id), page = await adminContext.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    await page.goto(base + "/producao");
    await page.getByText("Novo lote", { exact: true }).click();
    const form = page.locator("form").filter({ has: page.locator('input[name="command"][value="create"]') });
    await form.locator('[name="reference"]').fill(tag);
    await form.locator('[name="lot"]').fill(tag);
    await form.locator('[name="equipmentId"]').selectOption("manual");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: `outputs/manual-production-${width}.png`, fullPage: false });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await form.getByRole("button", { name: "Criar lote", exact: true }).click();
    await page.waitForURL(/lote=/);
    const batch = await db.productionBatch.findFirstOrThrow({ where: { createdById: admin.id, reference: tag } });
    batchId = batch.id;
    assert.equal(batch.equipmentId, null);
    await page.getByText("SL1 · Produção manual", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Iniciar lote", exact: true }).click();
    await page.getByRole("button", { name: "Fechar lote", exact: true }).waitFor();
    const opContext = await login(operator.id), op = await opContext.newPage();
    await op.goto(base + `/producao?lote=${batch.id}`);
    await op.getByRole("button", { name: "Iniciar o meu trabalho", exact: true }).click();
    await op.getByRole("button", { name: "Terminar o meu trabalho", exact: true }).click();
    await op.getByRole("button", { name: "Iniciar o meu trabalho", exact: true }).waitFor();
    const activity = await db.productionActivity.findFirstOrThrow({ where: { batchId: batch.id, collaboratorId: operator.id } });
    assert(activity.endedAt && activity.endedAt >= activity.startedAt);
    await op.goto(base + "/funcionario");
    await op.getByText(/Produção manual · Lote de produção/).waitFor();
    // Seed only our own pending call: do not send real email/push notifications.
    const call = await db.productionQualityCall.create({ data: { batchId: batch.id, calledAt: new Date(), notes: tag } });
    const qualityContext = await login(sgq.id);
    const payload = await qualityContext.request.get(base + "/api/producao/quality-requests");
    assert.equal(payload.status(), 200);
    assert.equal((await payload.json()).calls.find((c: { id: string }) => c.id === call.id).equipment, "Produção manual");
    const quality = await qualityContext.newPage();
    await quality.goto(base + `/producao?lote=${batch.id}`);
    const card = quality.locator(`#cq-${call.id}`);
    await card.getByRole("button", { name: "Iniciar CQ", exact: true }).click();
    await card.getByRole("button", { name: "Terminar CQ", exact: true }).click();
    await card.getByRole("button", { name: "Terminar CQ", exact: true }).waitFor({ state: "hidden" });
    assert((await db.productionQualityCall.findUniqueOrThrow({ where: { id: call.id } })).endedAt);
    await page.goto(base + `/producao?lote=${batch.id}`);
    await page.getByRole("button", { name: "Fechar lote", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('[name="quantity"]').fill("9");
    await dialog.locator('[name="wasteQuantity"]').fill("1");
    await dialog.locator('[name="confirmClose"]').check();
    await dialog.getByRole("button", { name: "Confirmar fecho", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await db.productionBatch.findUniqueOrThrow({ where: { id: batch.id } })).status, "DONE");
    const excel = await adminContext.request.get(base + `/api/producao/${batch.id}/export?format=xlsx`);
    assert.equal(excel.status(), 200);
    const workbook = XLSX.read(await excel.body(), { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Resumo, { header: 1 }) as unknown[][];
    assert.equal(rows.find(row => row[0] === "Equipamento")?.[1], "Produção manual");
    const pdf = await adminContext.request.get(base + `/api/producao/${batch.id}/export?format=pdf`);
    assert.equal(pdf.status(), 200);
    assert.equal((await pdf.body()).subarray(0, 4).toString(), "%PDF");
    await page.goto(base + "/producao?q=" + tag);
    const row = page.getByRole("row").filter({ hasText: tag });
    await row.getByText("Produção manual", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS: manual batch created with no equipment; operator times, employee day, SGQ popup/API, CQ start/end, closing and Excel/PDF exports; desktop/mobile. Only fixtures changed, no notifications sent.");
  } finally {
    await browser.close();
    const batches = await db.productionBatch.findMany({ where: { createdById: { in: users } }, select: { id: true } });
    const ids = [...new Set([...batches.map(b => b.id), ...(batchId ? [batchId] : [])])];
    await db.productionAudit.deleteMany({ where: { batchId: { in: ids } } });
    await db.productionActivity.deleteMany({ where: { batchId: { in: ids } } });
    await db.productionQualityCall.deleteMany({ where: { batchId: { in: ids } } });
    await db.productionBatch.deleteMany({ where: { id: { in: ids } } });
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
