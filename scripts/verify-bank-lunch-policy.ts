import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { previewAttendance, confirmAttendance, configureBank, reviewBankDay, approveBankDays, reconcileJanuaryLunch } from "@/lib/time-bank-service";
import { readIntervals } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "lunch-policy-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  try {
    async function user(suffix: string, role: "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const head = await user("head", "TICKET"), a = await user("a", "BASIC"), b = await user("b", "BASIC"), foreign = await user("foreign", "TICKET");
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departments.push(department.id);
    const people = [a, b], codes = people.map(() => "QA" + randomBytes(5).toString("hex").toUpperCase());
    for (let i = 0; i < people.length; i++) await db.user.update({ where: { id: people[i].id }, data: { departmentId: department.id, attendanceCode: codes[i] } });
    await configureBank(head, a.id, 0, "lunch", { lunchMinutes: 30, reason: "QA personal 30" });
    const book = XLSX.utils.book_new();
    const header = ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."];
    for (let i = 0; i < people.length; i++) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[codes[i] + " - " + people[i].name], header, ...["05-01-2026", "06-01-2026", "07-01-2026", "02-02-2026", "03-02-2026"].map(day => [day, "08:00", "12:00", "12:30", "16:30"])]), "Person" + i);
    const source = [{ name: "lunch.xlsx", bytes: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) }];
    const preview = await previewAttendance(head, source, "2026-01-01", "2026-02-28"); await confirmAttendance(head, preview.id);
    const day = (userId: string, date: string) => db.attendanceDay.findUniqueOrThrow({ where: { userId_day: { userId, day: date } } });
    assert.equal((await day(a.id, "2026-01-05")).lunchMinutes, 60);
    assert.equal((await day(b.id, "2026-01-05")).proposedMinutes, -30);
    assert.equal((await day(a.id, "2026-02-02")).proposedMinutes, 0);
    assert.equal((await day(b.id, "2026-02-02")).lunchMinutes, null);
    const configured = await configureBank(head, b.id, 0, "lunch", { lunchMinutes: 60, applyExisting: true, reason: "QA personal 60" });
    assert.equal(configured.changedDays, 2);
    assert.equal((await day(b.id, "2026-02-02")).proposedMinutes, -30);
    async function review(date: string, lunchMinutes = 30) {
      const old = await day(a.id, date);
      await reviewBankDay(head, old.id, old.revision, { intervals: readIntervals(old.intervals), kind: old.kind, morningOnly: false, lunchMinutes, lunchAfter: old.lunchAfter, notes: old.notes, reason: "QA review" });
      return day(a.id, date);
    }
    const january = await review("2026-01-05", 30);
    assert.equal(january.lunchMinutes, 60); assert.equal(january.proposedMinutes, -30);
    const approved = await review("2026-02-02"); await approveBankDays(head, [{ id: approved.id, revision: approved.revision }]);
    const ready = await review("2026-02-03");
    const profile = await db.timeBankProfile.findUniqueOrThrow({ where: { userId: a.id } });
    await assert.rejects(() => configureBank(foreign, a.id, profile.revision, "lunch", { lunchMinutes: 60, applyExisting: true, reason: "QA denied" }), /fora do teu departamento/);
    const changed = await configureBank(head, a.id, profile.revision, "lunch", { lunchMinutes: 60, applyExisting: true, reason: "QA update existing" });
    assert.equal(changed.changedDays, 1);
    assert.equal((await day(a.id, "2026-02-02")).status, "APPROVED");
    assert.equal((await day(a.id, "2026-02-02")).lunchMinutes, 30);
    assert.equal((await day(a.id, "2026-02-03")).status, "PENDING");
    assert.equal((await day(a.id, "2026-02-03")).proposedMinutes, -30);
    await assert.rejects(() => approveBankDays(head, [{ id: ready.id, revision: ready.revision }]), /mudou/);
    await assert.rejects(() => configureBank(head, a.id, profile.revision, "lunch", { lunchMinutes: 30, reason: "QA stale" }), /mudou/);
    await configureBank(head, a.id, profile.revision + 1, "lunch", { lunchMinutes: 30, reason: "QA future only" });
    assert.equal((await day(a.id, "2026-02-03")).lunchMinutes, 60);
    const legacy = await day(a.id, "2026-01-07");
    await db.attendanceDay.update({ where: { id: legacy.id }, data: { lunchMinutes: null } });
    assert.equal(await reconcileJanuaryLunch(head, a.id), 1);
    assert.equal(await reconcileJanuaryLunch(head, a.id), 0);
    assert.equal((await day(a.id, "2026-01-07")).lunchMinutes, 60);
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: { in: ids } }, _sum: { minutes: true } }))._sum.minutes, 0);
    assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 1);
    console.log("PASS: January fixed 60, personal February 30/60 or unset, existing pending recalculation, approval/revision protection, future-only option, idempotent January correction and scoped access. Fixtures only.");
  } finally {
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } });
    await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } }); await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departments } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
