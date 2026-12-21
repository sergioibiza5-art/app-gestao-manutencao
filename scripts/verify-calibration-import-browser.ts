import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1215-218-0_26.1215.218.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.CALIBRATION_TEST_URL || "http://localhost:3001";
async function main() {
  const db = getPrisma(), tag = "qa-cal-browser-" + randomBytes(5).toString("hex"), token = randomBytes(32).toString("hex");
  let userId: string | undefined, equipmentId: string | undefined, browser;
  try {
    const user = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: tag } }); userId = user.id;
    const equipment = await db.equipment.create({ data: { name: tag, code: tag, category: "QA" } }); equipmentId = equipment.id;
    await db.session.create({ data: { token, userId, expiresAt: new Date(Date.now() + 900000) } });
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(base + "/calibracao", { waitUntil: "networkidle" });
    mkdirSync("outputs/calibration-import", { recursive: true });
    const creation = page.getByRole("form", { name: "Nova calibração", exact: true });
    assert.equal(await page.locator("#nova-calibracao").getAttribute("open"), null);
    await page.screenshot({ path: "outputs/calibration-import/top-actions.png" });
    await page.getByRole("button", { name: "Nova calibração", exact: true }).click();
    assert(await creation.isVisible());
    await creation.getByLabel("Periodicidade", { exact: true }).selectOption("Anual");
    await creation.getByLabel("Data da calibração", { exact: true }).fill("2026-01-31");
    assert.equal(await creation.getByLabel("Próxima validade", { exact: true }).inputValue(), "2027-01-31");
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: "outputs/calibration-import/new-calibration-mobile.png" });
    await page.locator("#nova-calibracao").getByRole("button", { name: "Fechar", exact: true }).click();
    assert.equal(await page.locator("#nova-calibracao").getAttribute("open"), null);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const form = page.getByRole("form", { name: "Importar calibrações", exact: true });
    const headers = ["codigo_equipamento", "equipamento", "descricao", "data_calibracao", "proxima_validade", "aprovado"];
    const upload = async (rows: string[][]) => {
      if (!await form.isVisible()) await page.getByRole("button", { name: "Importar calibrações", exact: true }).first().click();
      await form.getByLabel("Ficheiro de calibrações").setInputFiles({ name: "teste.csv", mimeType: "text/csv", buffer: Buffer.from([headers, ...rows].map(row => row.join(";")).join("\n")) });
      await form.getByRole("button", { name: "Importar calibrações", exact: true }).click();
    };
    await upload([[tag, "Equipamento", "Anual", "31/02/2026", "26/01/2027", "SIM"]]);
    await form.getByRole("alert").filter({ hasText: "Linha 2" }).waitFor();
    assert.equal(await db.calibrationLog.count({ where: { equipmentId } }), 0);
    await form.getByRole("checkbox", { name: "Criar equipamentos em falta", exact: false }).uncheck();
    await upload([[tag, "Equipamento", "Anual", "26/01/2026", "26/01/2027", "SIM"], [tag + "-missing", "", "Anual", "26/01/2026", "", "SIM"]]);
    await form.getByRole("alert").filter({ hasText: "não encontrado" }).waitFor();
    assert.equal(await db.calibrationLog.count({ where: { equipmentId } }), 0);
    mkdirSync("outputs/calibration-import", { recursive: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await form.scrollIntoViewIfNeeded();
    await form.screenshot({ path: "outputs/calibration-import/mobile-error.png" });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await upload([[tag, "Equipamento", "Anual", "26/01/2026", "26/01/2027", "SIM"]]);
    await form.getByRole("status").filter({ hasText: "1 calibração" }).waitFor();
    let imported = await db.calibrationLog.findFirstOrThrow({ where: { equipmentId, active: true } });
    assert.equal(imported.calibrationDate.toISOString().slice(0, 10), "2026-01-26");
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, [tag, "Equipamento", "Bienal", "18/12/2026", "18/12/2028", "SIM"]]), "Calibracoes");
    await form.getByLabel("Ficheiro de calibrações").setInputFiles({ name: "teste.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) });
    await form.getByRole("button", { name: "Importar calibrações", exact: true }).click();
    await page.waitForTimeout(1000);
    for (let i = 0; i < 30; i++) {
      imported = await db.calibrationLog.findFirstOrThrow({ where: { equipmentId, active: true } });
      if (imported.periodicity === "Bienal") break;
      await page.waitForTimeout(500);
    }
    assert.equal(imported.calibrationDate.toISOString().slice(0, 10), "2026-12-18");
    assert.equal(imported.title, "Calibração"); assert.equal(imported.periodicity, "Bienal");
    const certificateRow = page.locator(`#calibration-${imported.id}`);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await certificateRow.locator("h3").innerText(), tag);
    await certificateRow.locator("summary").click();
    assert.equal(await certificateRow.getByLabel("Descrição da calibração", { exact: true }).inputValue(), "Calibração");
    assert.equal(await certificateRow.getByLabel("Periodicidade", { exact: true }).inputValue(), "Bienal");
    await certificateRow.getByLabel("Descrição da calibração", { exact: true }).fill("Verificação de precisão");
    await certificateRow.getByLabel("Periodicidade", { exact: true }).selectOption("Trienal");
    await certificateRow.getByRole("button", { name: "Guardar certificado", exact: true }).click();
    for (let i = 0; i < 30; i++) {
      imported = await db.calibrationLog.findUniqueOrThrow({ where: { id: imported.id } });
      if (imported.periodicity === "Trienal") break;
      await page.waitForTimeout(500);
    }
    assert.equal(imported.title, "Verificação de precisão"); assert.equal(imported.periodicity, "Trienal");
    await page.reload({ waitUntil: "networkidle" });
    await certificateRow.locator("summary").click();
    assert((await certificateRow.locator("summary").innerText()).includes("Periodicidade: Trienal"));
    assert.equal(await certificateRow.getByLabel("Descrição da calibração", { exact: true }).inputValue(), "Verificação de precisão");
    await certificateRow.getByRole("checkbox", { name: "Data manual", exact: true }).uncheck();
    const calibrationDateField = certificateRow.getByLabel("Data da calibração", { exact: true });
    const validityField = certificateRow.getByLabel("Próxima validade", { exact: true });
    assert.equal(await validityField.inputValue(), "2029-12-18");
    await certificateRow.getByLabel("Periodicidade", { exact: true }).selectOption("Anual");
    await calibrationDateField.fill("2028-02-29");
    assert.equal(await validityField.inputValue(), "2029-02-28");
    await validityField.fill("2029-03-05");
    assert(await certificateRow.getByRole("checkbox", { name: "Data manual", exact: true }).isChecked());
    await certificateRow.getByLabel("Periodicidade", { exact: true }).selectOption("Bienal");
    assert.equal(await validityField.inputValue(), "2029-03-05");
    const saveAndReload = async (manual: boolean, due: string) => {
      await certificateRow.getByRole("button", { name: "Guardar certificado", exact: true }).click();
      for (let i = 0; i < 40; i++) {
        imported = await db.calibrationLog.findUniqueOrThrow({ where: { id: imported.id } });
        if (imported.nextDueDateManual === manual && imported.nextDueDate?.toISOString().slice(0, 10) === due) break;
        await page.waitForTimeout(500);
      }
      assert.equal(imported.nextDueDateManual, manual); assert.equal(imported.nextDueDate?.toISOString().slice(0, 10), due);
      await page.reload({ waitUntil: "networkidle" }); await certificateRow.locator("summary").click();
      assert.equal(await validityField.inputValue(), due);
      assert.equal(await certificateRow.getByRole("checkbox", { name: "Data manual", exact: true }).isChecked(), manual);
    };
    await saveAndReload(true, "2029-03-05");
    await certificateRow.getByRole("checkbox", { name: "Data manual", exact: true }).uncheck();
    assert.equal(await validityField.inputValue(), "2030-02-28");
    await saveAndReload(false, "2030-02-28");
    await page.setViewportSize({ width: 390, height: 844 });
    await validityField.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await certificateRow.screenshot({ path: "outputs/calibration-import/automatic-validity-mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    const templateLink = page.locator('a[download="modelo_calibracoes.csv"]');
    const template = decodeURIComponent((await templateLink.getAttribute("href"))!.split(",").slice(1).join(","));
    assert(template.split("\n")[0].includes("descricao;periodicidade;numero_certificado"));
    await certificateRow.screenshot({ path: "outputs/calibration-import/periodicity-fields.png" });
    assert.equal(await db.calibrationLog.count({ where: { equipmentId } }), 2);
    await page.waitForFunction(() => {
      const form = document.querySelector('form[aria-label="Importar calibrações"]');
      const button = form?.querySelector("button");
      return button && !button.disabled && button.textContent?.includes("Importar calibrações");
    });
    await page.waitForTimeout(500);
    await upload([[tag, "Equipamento", "Sem validade", "mar/26", "N/A", "N/A"]]);
    for (let i = 0; i < 30; i++) {
      imported = await db.calibrationLog.findFirstOrThrow({ where: { equipmentId, active: true } });
      if (imported.title === "Sem validade") break;
      await page.waitForTimeout(500);
    }
    assert.equal(imported.calibrationDate.toISOString().slice(0, 10), "2026-03-01", await form.innerText());
    assert.equal(imported.nextDueDate, null);
    await page.reload({ waitUntil: "networkidle" });
    const warning = page.getByRole("status", { name: "Próxima validade em falta", exact: true });
    await warning.locator("summary").click();
    assert(await warning.getByRole("link", { name: `${tag} · ${tag}`, exact: true }).isVisible());
    await warning.screenshot({ path: "outputs/calibration-import/missing-validity.png" });
    if (!await form.isVisible()) await page.getByRole("button", { name: "Importar calibrações", exact: true }).first().click();
    await form.screenshot({ path: "outputs/calibration-import/desktop-success.png" });
    assert.deepEqual(errors, []);
    console.log("PASS: CSV/Excel import, automatic validity, leap years, manual override and return to auto persisted after reload, desktop/mobile. Only QA fixtures changed.");
  } finally {
    if (browser) await browser.close();
    await db.session.deleteMany({ where: { token } });
    if (equipmentId) {
      await db.document.deleteMany({ where: { equipmentId } });
      await db.calibrationLog.deleteMany({ where: { equipmentId } });
      await db.equipment.delete({ where: { id: equipmentId } });
    }
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
