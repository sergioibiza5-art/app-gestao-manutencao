import { loadEnvConfig } from "@next/env";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { departmentNameKey } from "@/lib/departments";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.DEPARTMENT_TEST_URL || "http://localhost:3024";
async function main() {
  const db = getPrisma(), tag = "departments-qa-" + randomBytes(5).toString("hex"), users: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    async function person(suffix: string, role: "ADMIN" | "TICKET" | "BASIC") {
      const u = await db.user.create({ data: { name: `${tag}-${suffix}`, role, email: "", password: randomBytes(32).toString("hex") } }); users.push(u.id); return u;
    }
    const admin = await person("admin", "ADMIN"), head = await person("head-a", "TICKET"), headB = await person("head-b", "BASIC"), member = await person("member-a", "TICKET"), memberB = await person("member-b", "TICKET");
    async function login(id: string) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const token = randomBytes(32).toString("hex");
      await db.session.create({ data: { token, userId: id, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
      return context;
    }
    const context = await login(admin.id), page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(base + "/departamentos");
    await page.getByText("Novo departamento", { exact: true }).click();
    const create = page.locator("form").filter({ has: page.locator('input[name="command"][value="department"]') }).filter({ hasNot: page.locator('input[name="id"]') });
    await create.locator('[name="name"]').fill(tag + " A");
    await create.locator('[name="responsibleId"]').selectOption(head.id);
    await create.getByRole("button", { name: "Criar departamento", exact: true }).click();
    await page.getByRole("heading", { name: tag + " A", exact: true }).waitFor();
    const a = await db.department.findUniqueOrThrow({ where: { nameKey: departmentNameKey(tag + " A") } });
    assert.equal(a.responsibleId, head.id);
    const b = await db.department.create({ data: { name: tag + " B", nameKey: departmentNameKey(tag + " B"), responsibleId: headB.id } });
    await db.user.update({ where: { id: memberB.id }, data: { departmentId: b.id } });
    await page.reload();
    await page.getByLabel("Pesquisar colaborador", { exact: true }).fill(tag);
    const memberForm = (id: string) => page.locator("form").filter({ has: page.locator(`input[name="id"][value="${id}"]`) });
    let form = memberForm(member.id);
    await form.locator('[name="departmentId"]').selectOption(a.id);
    await form.locator('[name="attendanceCode"]').fill(tag);
    await form.getByRole("button", { name: "Guardar atribuição", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('fieldset[disabled]'));
    await page.reload();
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: member.id } })).departmentId, a.id);
    form = memberForm(memberB.id);
    await form.locator('[name="attendanceCode"]').fill(tag);
    await form.getByRole("button", { name: "Guardar atribuição", exact: true }).click();
    await form.getByRole("alert").waitFor();
    assert.equal(await form.locator('[name="attendanceCode"]').inputValue(), tag);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: memberB.id } })).attendanceCode, null);
    await page.reload();
    form = memberForm(member.id);
    await db.user.update({ where: { id: member.id }, data: { attendanceCode: "UPDATED-" + tag } });
    await form.getByRole("button", { name: "Guardar atribuição", exact: true }).click();
    await form.getByText(/O colaborador foi alterado noutra janela/).waitFor();
    const headContext = await login(head.id), headPage = await headContext.newPage();
    await headPage.goto(base + "/departamentos");
    await headPage.getByRole("heading", { name: tag + " A", exact: true }).waitFor();
    let html = await headPage.content();
    assert(!html.includes(tag + " B"));
    assert(!html.includes(memberB.name));
    assert.equal(await headPage.getByText("Novo departamento", { exact: true }).count(), 0);
    assert.equal(await headPage.getByText("Atribuir colaboradores", { exact: true }).count(), 0);
    await db.user.update({ where: { id: head.id }, data: { productionCoordinator: true } });
    await headPage.reload();
    await headPage.getByRole("heading", { name: tag + " A", exact: true }).waitFor();
    const basicContext = await login(headB.id), basicPage = await basicContext.newPage();
    await basicPage.goto(base + "/departamentos");
    await basicPage.getByRole("heading", { name: tag + " B", exact: true }).waitFor();
    html = await basicPage.content();
    assert(!html.includes(member.name));
    await basicPage.goto(base + "/acessos");
    assert(!basicPage.url().includes("/acessos"));
    for (const width of [1440, 390]) {
      await headPage.setViewportSize({ width, height: 1000 });
      await headPage.goto(base + "/departamentos");
      await headPage.screenshot({ path: `outputs/departments-${width}.png`, fullPage: false });
      assert(await headPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Department overflow ${width}`);
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(base + "/departamentos");
      await page.getByLabel("Pesquisar colaborador", { exact: true }).fill(tag);
      if (width === 390) assert((await page.getByLabel("Pesquisar colaborador", { exact: true }).boundingBox())!.width > 300, "Search remains usable on mobile");
      await page.getByRole("heading", { name: "Atribuir colaboradores", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `outputs/departments-admin-${width}.png`, fullPage: false });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Assignment overflow ${width}`);
    }
    // Permission change on an already-open form must be enforced by the action.
    await db.department.create({ data: { name: tag + " C", nameKey: departmentNameKey(tag + " C"), responsibleId: admin.id } });
    await page.reload();
    await page.getByText("Novo departamento", { exact: true }).click();
    await create.locator('[name="name"]').fill(tag + " forbidden");
    await db.user.update({ where: { id: admin.id }, data: { role: "TICKET" } });
    await create.getByRole("button", { name: "Criar departamento", exact: true }).click();
    await create.getByText("Só o administrador pode alterar departamentos e atribuições.", { exact: true }).waitFor();
    assert.equal(await db.department.count({ where: { name: tag + " forbidden" } }), 0);
    await db.department.update({ where: { id: a.id }, data: { responsibleId: null } });
    await headPage.goto(base + "/departamentos");
    assert(!headPage.url().includes("/departamentos"));
    assert.deepEqual(errors, []);
    console.log("PASS: department creation, assignment, unique iTIME codes, form preservation, stale edits, scoped TICKET/BASIC/coordinator access, revoked access, server permissions and desktop/mobile. Only fixtures changed.");
  } finally {
    await browser.close();
    await db.user.updateMany({ where: { id: { in: users } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { nameKey: { startsWith: tag } } });
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
