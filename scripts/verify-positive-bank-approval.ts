import { loadEnvConfig } from "@next/env";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { previewPositiveBankDays, approvePositiveBankDays, confirmAttendance } from "@/lib/time-bank-service";
import { calculateBankDay } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "positive-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  let browser: { close(): Promise<void> } | undefined;
  try {
    async function user(suffix: string, role: "TICKET" | "BASIC" | "ADMIN") {
      const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u;
    }
    const head = await user("head", "TICKET"), otherHead = await user("other-head", "TICKET"), admin = await user("admin", "ADMIN"), a = await user("member", "BASIC"), b = await user("foreign", "BASIC");
    for (const [h, member] of [[head, a], [otherHead, b]]) {
      const d = await db.department.create({ data: { name: tag + h.id, nameKey: tag + h.id, responsibleId: h.id } }); departments.push(d.id);
      await db.user.update({ where: { id: member.id }, data: { departmentId: d.id } });
    }
    async function day(userId: string, index: number, patch: Record<string, unknown> = {}) {
      const day = new Date(Date.UTC(2026, 1, 2 + index)).toISOString().slice(0, 10);
      const intervals = [{ start: "08:00", end: "12:00", returned: false }, { start: "12:30", end: "17:15", returned: false }];
      const input = { day, intervals, kind: "NORMAL", morningOnly: false, lunchMinutes: 30, lunchAfter: 0 };
      return db.attendanceDay.create({ data: { ...input, userId, intervals, raw: {}, rawHash: randomUUID(), sourceName: "fixture.xlsx", importId: tag, proposedMinutes: calculateBankDay(input).delta, status: "PENDING", notes: "QA preserve notes", ...patch } });
    }
    for (let i = 0; i < 55; i++) await day(a.id, i);
    const foreign = await day(b.id, 0);
    const negative = await day(a.id, 70, { proposedMinutes: -3 });
    await day(a.id, 71, { intervals: [{ start: "08:00", end: "", returned: false }] });
    await day(a.id, 72, { lunchMinutes: null });
    await day(a.id, 73, { status: "NEEDS_CONFIG" });
    const changed = await day(a.id, 74);
    const summary = await previewPositiveBankDays(head); assert.equal(summary.count, 56); assert.equal(summary.people.length, 1);
    assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 0);
    await assert.rejects(() => previewPositiveBankDays(a), /Sem autorização/);
    await assert.rejects(() => approvePositiveBankDays(otherHead, summary.id), /expirada/);
    await assert.rejects(() => confirmAttendance(head, summary.id), /expirada/);
    await db.attendanceDay.update({ where: { id: changed.id }, data: { revision: { increment: 1 } } });
    await assert.rejects(() => approvePositiveBankDays(head, summary.id), /alterados/);
    assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 0);
    await db.attendanceDay.delete({ where: { id: changed.id } });
    const own = await previewPositiveBankDays(head); assert.equal(own.count, 55);
    const adminView = await previewPositiveBankDays(admin); assert(adminView.people.some(p => p.id === b.id)); assert(adminView.people.some(p => p.id === a.id));
    if (process.env.TIME_BANK_TEST_URL) {
      const require = createRequire(import.meta.url);
      const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
      const instance = await chromium.launch({ channel: "msedge", headless: true }); browser = instance;
      const base = process.env.TIME_BANK_TEST_URL, token = randomBytes(32).toString("hex");
      await db.session.create({ data: { token, userId: head.id, expiresAt: new Date(Date.now() + 3600000) } });
      const context = await instance.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
      const page = await context.newPage(), errors: string[] = []; page.on("pageerror", (e: Error) => errors.push(e.message));
      await page.goto(base + "/departamentos/horas?from=2026-02-01&to=2026-04-30");
      const panel = page.getByRole("region", { name: "Aprovação de horas positivas", exact: true });
      await panel.getByRole("button", { name: "Aprovar todas as positivas", exact: true }).click();
      await panel.getByRole("heading", { name: /Confirmar aprovação de 55 dias/ }).waitFor();
      assert(!await panel.getByText(b.name, { exact: true }).count());
      await panel.getByRole("button", { name: "Confirmar aprovação das positivas", exact: true }).click();
      assert.equal(await db.timeBankMovement.count({ where: { userId: a.id } }), 0);
      await panel.getByRole("heading").click();
      for (const width of [1440, 820, 390]) { await page.setViewportSize({ width, height: 1000 }); await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: `outputs/bank-positive-${width}.png` }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); }
      await panel.getByRole("checkbox").check();
      await panel.getByRole("button", { name: "Confirmar aprovação das positivas", exact: true }).click();
      await panel.getByRole("status").filter({ hasText: "55 dia(s) aprovado(s)" }).waitFor();
      await panel.getByRole("button", { name: "Aprovar todas as positivas", exact: true }).click();
      await panel.getByText("Sem horas positivas por aprovar.", { exact: true }).waitFor(); assert.deepEqual(errors, []);
      const basicToken = randomBytes(32).toString("hex");
      await db.session.create({ data: { token: basicToken, userId: a.id, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: basicToken, url: base }]);
      await page.goto(base + "/departamentos/horas"); await page.waitForURL((url: URL) => !url.pathname.startsWith("/departamentos/horas")); assert.equal(await page.getByRole("button", { name: "Aprovar todas as positivas", exact: true }).count(), 0);
    } else {
      const result = await Promise.all([approvePositiveBankDays(head, own.id), approvePositiveBankDays(head, own.id)]);
      assert.equal(result.filter(r => r.repeated).length, 1);
    }
    assert.equal(await db.timeBankMovement.count({ where: { userId: a.id } }), 55);
    assert.equal(await db.attendanceDay.count({ where: { userId: a.id, status: "APPROVED" } }), 55);
    assert.equal((await db.attendanceDay.findUniqueOrThrow({ where: { id: negative.id } })).status, "PENDING");
    assert.equal((await db.attendanceDay.findUniqueOrThrow({ where: { id: foreign.id } })).status, "PENDING");
    assert.equal(await db.attendanceDay.count({ where: { userId: a.id, notes: { not: "QA preserve notes" } } }), 0);
    const revised = await day(a.id, 80, { approvedMinutes: 15, approvedAt: new Date(), status: "READY" });
    await db.timeBankMovement.create({ data: { userId: a.id, dayId: revised.id, day: revised.day, minutes: 15, kind: "DAY", reason: "QA prior credit", actorId: head.id, actorName: head.name } });
    const revisedPreview = await previewPositiveBankDays(head); assert.equal(revisedPreview.count, 1); assert.equal(revisedPreview.minutes, revised.proposedMinutes! - 15);
    await approvePositiveBankDays(head, revisedPreview.id);
    const revisedTotal = await db.timeBankMovement.aggregate({ where: { dayId: revised.id }, _sum: { minutes: true } }); assert.equal(revisedTotal._sum.minutes, revised.proposedMinutes);
    const other = await previewPositiveBankDays(otherHead);
    await db.department.update({ where: { id: departments[1] }, data: { responsibleId: head.id } });
    await assert.rejects(() => approvePositiveBankDays(otherHead, other.id), /Sem autorização/);
    // Admin confirmation uses a fixture-only snapshot, never the broad admin preview.
    const fixture = await db.attendanceUpload.findUniqueOrThrow({ where: { id: other.id } });
    const adminFixture = await db.attendanceUpload.create({ data: { actorId: admin.id, actorName: admin.name, status: "POSITIVE_PREVIEW", payload: fixture.payload!, summary: fixture.summary! } });
    await approvePositiveBankDays(admin, adminFixture.id);
    await approvePositiveBankDays(admin, adminFixture.id);
    assert.equal(await db.timeBankMovement.count({ where: { userId: b.id } }), 1);
    assert.equal(await db.timeBankEvent.count({ where: { userId: { in: ids }, action: "Horas positivas aprovadas em conjunto" } }), 57);
    console.log("PASS: >50 days, department scope, administrator access, explicit confirmation, stale preview rollback, incomplete/negative/config excluded, repeated/concurrent safety, audit and preserved inputs. Fixtures only.");
  } finally {
    await browser?.close();
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } }); await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } }); await db.department.deleteMany({ where: { id: { in: departments } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
