import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { assignedTaskPlanHref, buildDailyPlanData } from "@/lib/daily-plan";
import { parseLisbonDateTimeInput } from "@/lib/lisbon-time";
loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.PLAN_TEST_URL || "http://localhost:3021";
const at = (value: string) => parseLisbonDateTimeInput(value)!;

async function main() {
  const db = getPrisma(), tag = `month-qa-${randomBytes(4).toString("hex")}`, userIds: string[] = [], taskIds: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const make = async (suffix: string, role: "ADMIN" | "USER", productionCoordinator = false) => {
      const user = await db.user.create({ data: { name: `${tag}-${suffix}`, email: "", role, productionCoordinator, password: `${tag}-private-password` } }); userIds.push(user.id); return user;
    };
    const admin = await make("admin", "ADMIN"), person = await make("person", "USER"), other = await make("other", "USER"), coordinator = await make("coordinator", "USER", true);
    const task = async (suffix: string, due: string | null, assignedToId: string | null = person.id, extra = {}) => {
      const row = await db.task.create({ data: { title: `${tag}-${suffix}`, description: `Descrição ${suffix}`, createdById: admin.id, assignedToId, startDate: at("2032-01-01T00:00"), dueDate: due ? at(due) : null, isRecurring: false, ...extra } }); taskIds.push(row.id); return row;
    };
    const overdue = await task("previous-pending", "2032-06-30T12:00"), first = await task("first", "2032-07-01T00:00"), future = await task("future", "2032-07-21T12:00"), last = await task("last", "2032-07-31T23:59");
    const next = await task("next-month", "2032-08-01T00:00"), precedence = await task("due-date-priority", "2032-08-01T12:00", person.id, { nextDue: at("2032-07-10T00:00") });
    const recurring = await task("recurring", null, person.id, { isRecurring: true, frequency: "WEEKLY", nextDue: at("2032-07-19T12:00") });
    const undated = await task("undated", null, person.id, { startDate: at("2032-07-10T12:00") });
    const progress = await task("in-progress", "2032-07-07T12:00", person.id, { status: "IN_PROGRESS" });
    const completed = await task("completed", "2032-07-15T12:00", person.id, { status: "COMPLETED" });
    const secret = await task("other-person", "2032-07-15T12:00", other.id), unassigned = await task("unassigned", "2032-07-15T12:00", null);
    const expected = [overdue, first, future, last, recurring, undated, progress].map(t => t.id).sort();
    for (const userId of [undefined, "ALL", other.id]) {
      const month = await buildDailyPlanData(db, person, { date: "2032-07", period: "month", userId });
      assert.equal(month.selectedUserId, person.id);
      assert.deepEqual(month.tasks.map(t => t.id).sort(), expected);
      assert.equal(month.period, "month"); assert.ok(month.dateLabel.includes("julho"));
    }
    const day = await buildDailyPlanData(db, person, { date: "2032-07-05" });
    assert.deepEqual(day.tasks.map(t => t.id).sort(), [overdue.id, first.id].sort());
    const team = await buildDailyPlanData(db, admin, { date: "2032-07", period: "month", userId: "ALL" });
    assert.ok(team.tasks.some(t => t.id === secret.id)); assert.ok(team.tasks.some(t => t.id === unassigned.id));
    assert.deepEqual(Object.keys(team.users.find(u => u.id === person.id)!).sort(), ["id", "name"]);
    const selected = await buildDailyPlanData(db, admin, { date: "2032-07", period: "month", userId: other.id });
    assert.deepEqual(selected.tasks.map(t => t.id), [secret.id]);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }), page = await context.newPage();
    const errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
    const signIn = async (id: string) => {
      const token = randomBytes(32).toString("hex");
      await db.session.create({ data: { token, userId: id, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
    };
    await signIn(person.id);
    await page.goto(`${base}/plano?date=2032-07-05`);
    await page.getByRole("heading", { name: "Plano do dia", exact: true }).waitFor();
    assert.equal(await page.getByTestId(`plan-task-${future.id}`).count(), 0);
    const filters = page.getByTestId("plan-filters");
    await filters.getByRole("button", { name: "Mês", exact: true }).click();
    assert.equal(await filters.locator('[name="date"]').getAttribute("type"), "month");
    await filters.getByRole("button", { name: "Filtrar", exact: true }).click();
    await page.getByRole("heading", { name: "Plano do mês", exact: true }).waitFor();
    for (const id of expected) await page.getByTestId(`plan-task-${id}`).waitFor();
    for (const t of [next, precedence, completed, secret, unassigned]) assert.equal(await page.getByTestId(`plan-task-${t.id}`).count(), 0);
    assert.equal(await filters.locator('[name="userId"]').count(), 0);
    assert.equal(await page.locator('a[href^="/tarefas"]').count(), 0);
    assert.ok((await page.getByTestId(`plan-task-${future.id}`).innerText()).includes("Descrição future"));
    assert.ok((await page.getByTestId(`plan-task-${first.id}`).innerText()).includes("01/07/2032"));
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.screenshot({ path: `outputs/monthly-plan-${width}.png`, fullPage: true });
    }
    await filters.locator('[name="date"]').fill("2032-08");
    await filters.getByRole("button", { name: "Filtrar", exact: true }).click();
    await page.getByTestId(`plan-task-${next.id}`).waitFor();
    await page.goto(`${base}/plano?periodo=mes&date=2032-07&userId=${other.id}`);
    await page.getByTestId(`plan-task-${future.id}`).waitFor(); assert.equal(await page.getByTestId(`plan-task-${secret.id}`).count(), 0);
    await page.goto(base + assignedTaskPlanHref(future));
    await page.getByTestId(`plan-task-${future.id}`).waitFor();
    assert.equal(new URL(page.url()).hash, `#task-${future.id}`);
    await page.goto(`${base}/funcionario`);
    await page.getByRole("link", { name: "Tarefas do mês", exact: true }).click();
    await page.getByRole("heading", { name: "Plano do mês", exact: true }).waitFor();
    await signIn(admin.id);
    await page.goto(`${base}/plano?periodo=mes&date=2032-07&userId=${other.id}`);
    await page.getByTestId(`plan-task-${secret.id}`).waitFor();
    assert.equal(await page.getByTestId(`plan-task-${future.id}`).count(), 0);
    assert.equal((await page.content()).includes(`${tag}-private-password`), false);
    await signIn(coordinator.id);
    await page.goto(`${base}/plano?periodo=mes`);
    assert.equal(new URL(page.url()).pathname, "/funcionario");
    assert.equal(await page.getByRole("link", { name: "Tarefas do mês", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS: daily view unchanged; complete month including future/last-day/recurring/undated and previous pending tasks; later months excluded; due date precedence; employee isolation despite forged filters; admin team selection; private data not serialized; home shortcut; coordinator restrictions; desktop/tablet/mobile. No existing tasks changed.");
  } finally {
    await browser.close();
    await db.task.deleteMany({ where: { id: { in: taskIds } } });
    await db.session.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
