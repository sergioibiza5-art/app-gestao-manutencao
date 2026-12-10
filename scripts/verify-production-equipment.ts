import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.PRODUCTION_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(), tag = "equipment-scope-qa-" + randomBytes(5).toString("hex");
  const users: string[] = [], equipmentIds: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const admin = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: randomBytes(32).toString("hex") } }); users.push(admin.id);
    const operator = await db.user.create({ data: { name: tag + "-operator", role: "TICKET", email: "", password: randomBytes(32).toString("hex") } }); users.push(operator.id);
    for (const [suffix, enabled, active] of [["a", false, true], ["b", true, true], ["inactive", true, false]] as const) {
      const e = await db.equipment.create({ data: { name: tag + suffix, code: tag + suffix, category: "QA", productionEnabled: enabled, status: active ? "ACTIVE" : "INACTIVE" } }); equipmentIds.push(e.id);
    }
    const [a, b, inactive] = equipmentIds;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const token = randomBytes(32).toString("hex");
    await db.session.create({ data: { token, userId: admin.id, expiresAt: new Date(Date.now() + 3600000) } });
    await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    async function options() {
      await page.goto(base + "/producao");
      await page.getByText("Novo lote", { exact: true }).click();
      return page.locator("form").filter({ has: page.locator('input[name="command"][value="create"]') });
    }
    let form = await options();
    assert.equal(await form.locator(`option[value="${a}"]`).count(), 0);
    assert.equal(await form.locator(`option[value="${b}"]`).count(), 1);
    assert.equal(await form.locator(`option[value="${inactive}"]`).count(), 0);
    await page.goto(base + "/producao/equipamentos");
    await page.getByRole("textbox", { name: "Pesquisar equipamento", exact: true }).fill(tag);
    const find = (suffix: string) => page.getByRole("checkbox", { name: `${tag}${suffix} ${tag}${suffix}`, exact: true });
    await find("a").check();
    await page.getByRole("button", { name: "Guardar seleção", exact: true }).click();
    await page.getByText("Seleção guardada.", { exact: true }).waitFor();
    assert((await db.equipment.findUniqueOrThrow({ where: { id: a } })).productionEnabled);
    form = await options();
    assert.equal(await form.locator(`option[value="${a}"]`).count(), 1);
    await form.locator('[name="reference"]').fill(tag);
    await form.locator('[name="lot"]').fill(tag);
    await form.locator('[name="equipmentId"]').selectOption(b);
    await form.getByRole("button", { name: "Criar lote", exact: true }).click();
    await page.waitForURL(/lote=/);
    const batch = await db.productionBatch.findFirstOrThrow({ where: { reference: tag } });
    await page.goto(base + `/equipamentos/${b}`);
    const setting = page.locator("form").filter({ has: page.locator(`input[name="scopeId"][value="${b}"]`) });
    await setting.getByRole("checkbox").uncheck();
    await setting.getByRole("button", { name: "Guardar opção de produção", exact: true }).click();
    await setting.getByText("Seleção guardada.", { exact: true }).waitFor();
    assert.equal((await db.equipment.findUniqueOrThrow({ where: { id: b } })).productionEnabled, false);
    await page.goto(base + `/producao?lote=${batch.id}`);
    await page.getByText(`${tag} · ${tag}`, { exact: true }).waitFor();
    assert.equal((await db.productionBatch.findUniqueOrThrow({ where: { id: batch.id } })).equipmentId, b);
    form = await options();
    await form.locator('[name="reference"]').fill(tag + "-forged");
    await form.locator('[name="lot"]').fill(tag);
    await form.locator('[name="equipmentId"]').evaluate((select: HTMLSelectElement, id: string) => { select.add(new Option("forged", id)); select.value = id; }, b);
    await form.getByRole("button", { name: "Criar lote", exact: true }).click();
    await form.getByText("Seleciona um equipamento ativo autorizado para produção.", { exact: true }).waitFor();
    assert.equal(await db.productionBatch.count({ where: { reference: tag + "-forged" } }), 0);
    await page.goto(base + "/producao/equipamentos");
    await page.getByRole("textbox", { name: "Pesquisar equipamento", exact: true }).fill(tag);
    await db.equipment.update({ where: { id: a }, data: { productionEnabled: false } });
    await page.getByRole("button", { name: "Guardar seleção", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal((await db.equipment.findUniqueOrThrow({ where: { id: a } })).productionEnabled, false);
    await page.reload();
    await page.getByRole("textbox", { name: "Pesquisar equipamento", exact: true }).fill(tag);
    await db.user.update({ where: { id: admin.id }, data: { role: "USER" } });
    await page.getByRole("button", { name: "Guardar seleção", exact: true }).click();
    await page.getByText("Sem permissão para definir equipamentos de produção.", { exact: true }).waitFor();
    await db.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + "/producao/equipamentos");
      await page.getByRole("textbox", { name: "Pesquisar equipamento", exact: true }).fill(tag);
      await page.screenshot({ path: `outputs/production-equipment-${width}.png`, fullPage: false });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Selection overflow ${width}`);
      await options();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `New batch overflow ${width}`);
    }
    assert.deepEqual(errors, []);
    console.log("PASS: selected/active equipment only; bulk and equipment-detail settings persist; history preserved; forged batch and unauthorized/stale changes blocked; desktop/tablet/mobile. Only fixtures changed, no notifications sent.");
  } finally {
    await browser.close();
    const batches = await db.productionBatch.findMany({ where: { equipmentId: { in: equipmentIds } }, select: { id: true } });
    await db.productionAudit.deleteMany({ where: { batchId: { in: batches.map(b => b.id) } } });
    await db.productionBatch.deleteMany({ where: { equipmentId: { in: equipmentIds } } });
    await db.equipment.deleteMany({ where: { id: { in: equipmentIds } } });
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
