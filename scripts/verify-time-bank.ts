import { loadEnvConfig } from "@next/env";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { previewAttendance, confirmAttendance, reviewBankDay, approveBankDays, rejectBankDay, configureBank, adjustBank } from "@/lib/time-bank-service";
import { bankStatement } from "@/lib/time-bank-data";
import { calculateBankDay, readIntervals } from "@/lib/time-bank";
import { parseAttendance } from "@/lib/attendance-import";

loadEnvConfig(process.cwd());
const header = ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."];
async function main() {
  const db = getPrisma(), tag = "bank-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departmentIds: string[] = [];
  try {
    async function user(suffix: string, role: "ADMIN" | "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const admin = await user("admin", "ADMIN"), head = await user("head", "TICKET"), member = await user("member", "BASIC"), outsider = await user("outsider", "TICKET");
    const a = await db.department.create({ data: { name: tag + " A", nameKey: tag + " a", responsibleId: head.id } }); departmentIds.push(a.id);
    const b = await db.department.create({ data: { name: tag + " B", nameKey: tag + " b", responsibleId: outsider.id } }); departmentIds.push(b.id);
    const code = "QA" + randomBytes(5).toString("hex").toUpperCase();
    await db.user.update({ where: { id: member.id }, data: { departmentId: a.id, attendanceCode: code } });
    const from = "2026-12-05", to = "2026-12-11";
    function file(end = "17:10") {
      const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([
        [code + " - " + member.name], header,
        ["05-12-2026", "08:00", "08:05"],
        ["07-12-2026", "08:00", "12:00", "12:30", end],
        ["08-12-2026", "08:00", "08:03", null, null, null, null, null, null, null, null, null, null, "99:00", "Feriado"],
        ["09-12-2026", "08:00", "12:00"],
        ["10-12-2026", "08:00", "12:00", "12:30", "16:30", "19:00", "19:05"],
        ["11-12-2026", null, null, null, null, null, null, null, null, null, null, null, null, null, "Férias"],
      ]), "Sheet1"); return [{ name: "itime-test.xlsx", bytes: XLSX.write(w, { type: "buffer", bookType: "xlsx" }) as Uint8Array }];
    }
    await configureBank(head, member.id, 0, "lunch", { lunchMinutes: 30, reason: "QA lunch" });
    const preview = await previewAttendance(head, file(), from, to);
    assert.equal(preview.count, 6);
    assert.equal((await confirmAttendance(head, preview.id)).changed, 6);
    assert.equal((await confirmAttendance(head, preview.id)).changed, 0);
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, 8);
    assert.equal((await bankStatement(member, member.id, false, { from, to })).available, null);
    await assert.rejects(() => previewAttendance(outsider, file(), from, to), /não estás autorizado/);
    async function review(day: string, patch: { morningOnly?: boolean; markReturn?: boolean } = {}) {
      const row = await db.attendanceDay.findUniqueOrThrow({ where: { userId_day: { userId: member.id, day } } });
      const intervals = readIntervals(row.intervals); if (patch.markReturn) intervals[2].returned = true;
      await reviewBankDay(head, row.id, row.revision, { intervals, kind: row.kind, morningOnly: patch.morningOnly || false, lunchMinutes: row.lunchMinutes, lunchAfter: patch.markReturn ? 0 : row.lunchAfter, notes: row.notes, reason: "QA validation" });
      return db.attendanceDay.findUniqueOrThrow({ where: { id: row.id } });
    }
    let normal = await review("2026-12-07"); assert.equal(normal.proposedMinutes, 40);
    await assert.rejects(() => approveBankDays(member, [{ id: normal.id, revision: normal.revision }]), /fora do teu departamento/);
    const concurrent = await Promise.allSettled([approveBankDays(head, [{ id: normal.id, revision: normal.revision }]), approveBankDays(head, [{ id: normal.id, revision: normal.revision }])]);
    assert.equal(concurrent.filter(x => x.status === "fulfilled").length, 1);
    assert.equal((await db.timeBankMovement.aggregate({ where: { userId: member.id }, _sum: { minutes: true } }))._sum.minutes, 48);
    const weekend = await review("2026-12-05"), holiday = await review("2026-12-08"), negative = await review("2026-12-09", { morningOnly: true }), returned = await review("2026-12-10", { markReturn: true }), exempt = await review("2026-12-11");
    assert.equal(weekend.proposedMinutes, 5); assert.equal(holiday.proposedMinutes, 3); assert.equal(negative.proposedMinutes, -240); assert.equal(returned.proposedMinutes, 5); assert.equal(exempt.proposedMinutes, 0);
    await approveBankDays(head, [{ id: negative.id, revision: negative.revision }]);
    assert.equal((await bankStatement(member, member.id, false, { from, to })).approved, -187);
    const same = await previewAttendance(head, file(), from, to); assert.equal((await confirmAttendance(head, same.id)).same, 6);
    const modified = await previewAttendance(head, file("17:20"), from, to); assert.equal((await confirmAttendance(head, modified.id)).changed, 1);
    assert.equal((await bankStatement(member, member.id, false, { from, to })).approved, -187);
    normal = await review("2026-12-07"); await approveBankDays(head, [{ id: normal.id, revision: normal.revision }]);
    assert.equal((await bankStatement(member, member.id, false, { from, to })).approved, -177);
    normal = await review("2026-12-07"); await rejectBankDay(head, normal.id, normal.revision, "QA rejected revision");
    assert.equal((await bankStatement(member, member.id, false, { from, to })).approved, -177);
    const stale = await previewAttendance(head, file("17:30"), from, to); await review("2026-12-07");
    await assert.rejects(() => confirmAttendance(head, stale.id), /pré-visualização/);
    const profile = await db.timeBankProfile.findUniqueOrThrow({ where: { userId: member.id } });
    await assert.rejects(() => configureBank(head, member.id, profile.revision, "opening", { through: "2026-12-08", amount: "01:00", reason: "QA opening" }), /administrador/);
    await configureBank(admin, member.id, profile.revision, "opening", { through: "2026-12-08", amount: "01:00", reason: "QA opening" });
    assert.equal((await bankStatement(member, member.id, false, { from, to })).available, -175);
    const requestId = randomUUID(); await adjustBank(head, member.id, "2026-12-11", "01:00", "QA adjustment", requestId); await adjustBank(head, member.id, "2026-12-11", "01:00", "QA adjustment", requestId);
    assert.equal((await bankStatement(member, member.id, false, { from, to })).available, -115);
    await assert.rejects(() => adjustBank(head, member.id, "2026-12-07", "01:00", "QA bad date", randomUUID()), /posterior/);
    await assert.rejects(() => bankStatement(outsider, member.id, false, { from, to }), /teu banco/);
    const sourcePath = "C:/Users/OAS-MANUTENCAO1/Downloads/iTIMEweb_25_-_Sergio_Cardoso_20261211T071514209Z.xlsx";
    if (process.argv.includes("--source")) {
      const source = parseAttendance(readFileSync(sourcePath), "itime-source.xlsx");
      assert.equal(source.length, 343);
      const sample = source.find(r => r.day === "2026-01-05")!;
      assert.equal(calculateBankDay({ ...sample, morningOnly: false, lunchMinutes: 60, lunchAfter: 0 }).delta, -11);
      console.log("PASS: actual supplied workbook parsed read-only; sample reconciles to punches, not exported EXTRAS. No actual attendance saved.");
    }
    const earlyIntervals = [{ start: "06:47", end: "07:03", returned: true }, { start: "08:14", end: "12:05", returned: false }, { start: "12:51", end: "17:11", returned: false }];
    const early = await db.attendanceDay.create({ data: { userId: member.id, day: "2026-01-22", raw: { punches: ["06:47", "07:03", "08:14", "12:05", "12:51", "17:11", "", ""] }, rawHash: tag, sourceName: "QA early extra", importId: preview.id, intervals: earlyIntervals, lunchMinutes: 60, lunchAfter: 0, scheduleStart: "08:30", scheduleEnd: "17:30" } });
    await reviewBankDay(head, early.id, early.revision, { intervals: earlyIntervals, kind: "NORMAL", morningOnly: false, lunchMinutes: 60, lunchAfter: 0, notes: "QA early extra", reason: "QA early separate extra and ordinary work" });
    const readyEarly = await db.attendanceDay.findUniqueOrThrow({ where: { id: early.id } });
    assert.equal(readyEarly.proposedMinutes, -3); assert.equal(readyEarly.status, "READY");
    await approveBankDays(head, [{ id: early.id, revision: readyEarly.revision }]);
    const approvedEarly = await db.attendanceDay.findUniqueOrThrow({ where: { id: early.id } });
    assert.equal(approvedEarly.approvedMinutes, -3); assert.deepEqual(approvedEarly.intervals, earlyIntervals); assert.deepEqual(approvedEarly.raw, early.raw);
    const noWork = await db.attendanceDay.create({ data: { userId: member.id, day: "2026-01-21", raw: { punches: [] }, rawHash: tag, sourceName: "QA no work", importId: preview.id, intervals: [], kind: "EXEMPT", justifiedMinutes: 240 } });
    const absentInput = { intervals: [], kind: "EXEMPT", morningOnly: false, justifiedMinutes: 240, lunchMinutes: null, lunchAfter: null, notes: "QA confirmed no work", reason: "QA partial justified absence" };
    await assert.rejects(() => reviewBankDay(head, noWork.id, noWork.revision, absentInput), /Sem picagens normais/);
    await assert.rejects(() => reviewBankDay(outsider, noWork.id, noWork.revision, { ...absentInput, noWorkConfirmed: true }), /fora do teu departamento/);
    await reviewBankDay(head, noWork.id, noWork.revision, { ...absentInput, noWorkConfirmed: true });
    const readyAbsent = await db.attendanceDay.findUniqueOrThrow({ where: { id: noWork.id } });
    assert.equal(readyAbsent.status, "READY"); assert.equal(readyAbsent.noWorkConfirmed, true); assert.equal(readyAbsent.proposedMinutes, -240); assert.equal(readyAbsent.approvedMinutes, 0);
    assert.deepEqual(readyAbsent.raw, noWork.raw);
    await approveBankDays(head, [{ id: noWork.id, revision: readyAbsent.revision }]);
    const approvedAbsent = await db.attendanceDay.findUniqueOrThrow({ where: { id: noWork.id } });
    assert.equal(approvedAbsent.approvedMinutes, -240); assert.equal(approvedAbsent.noWorkConfirmed, true);
    await assert.rejects(() => reviewBankDay(head, noWork.id, approvedAbsent.revision, { ...absentInput, intervals: earlyIntervals, noWorkConfirmed: true }), /períodos de trabalho vazios/);
    assert.deepEqual(await db.attendanceDay.findUniqueOrThrow({ where: { id: noWork.id } }), approvedAbsent);
    const absenceBook = XLSX.utils.book_new(), absenceRow = Array(15).fill("");
    absenceRow[0] = "21/01/2026"; absenceRow[10] = "04:00";
    XLSX.utils.book_append_sheet(absenceBook, XLSX.utils.aoa_to_sheet([[code + " - " + member.name], header, absenceRow]), "QA absence");
    const absenceFile = [{ name: "QA-absence.xlsx", bytes: new Uint8Array(XLSX.write(absenceBook, { type: "buffer", bookType: "xlsx" })) }];
    const absenceImport = await previewAttendance(head, absenceFile, "2026-01-21", "2026-01-21");
    await confirmAttendance(head, absenceImport.id);
    const reimportedAbsent = await db.attendanceDay.findUniqueOrThrow({ where: { id: noWork.id } });
    assert.equal(reimportedAbsent.noWorkConfirmed, false); assert.equal(reimportedAbsent.approvedMinutes, -240); assert.equal(reimportedAbsent.proposedMinutes, null);
    const consultationIntervals = [{ start: "07:45", end: "08:45", returned: false }, { start: "13:00", end: "18:30", returned: false }];
    const consultation = await db.attendanceDay.create({ data: { userId: member.id, day: "2026-01-20", raw: { punches: ["07:45", "08:45", "13:00", "18:30"] }, rawHash: tag, sourceName: "QA consultation", importId: preview.id, intervals: consultationIntervals, kind: "EXEMPT", justifiedMinutes: 120, approvedAt: new Date(), approvedById: head.id, approvedByName: head.name } });
    await reviewBankDay(head, consultation.id, consultation.revision, { intervals: consultationIntervals, kind: "EXEMPT", justifiedMinutes: 120, morningOnly: false, lunchMinutes: 30, lunchAfter: 0, scheduleOverride: true, scheduleStart: "07:00", scheduleEnd: "15:30", notes: "QA consultation", reason: "QA justified hours reduce work target" });
    const readyConsultation = await db.attendanceDay.findUniqueOrThrow({ where: { id: consultation.id } });
    assert.equal(readyConsultation.proposedMinutes, 30); assert.equal(readyConsultation.status, "READY"); assert.equal(readyConsultation.approvedMinutes, 0);
    await approveBankDays(head, [{ id: consultation.id, revision: readyConsultation.revision }]);
    const approvedConsultation = await db.attendanceDay.findUniqueOrThrow({ where: { id: consultation.id } });
    assert.equal(approvedConsultation.approvedMinutes, 30); assert.deepEqual(approvedConsultation.raw, consultation.raw);
    await db.timeBankMovement.create({ data: { userId: member.id, day: "2026-01-31", minutes: 0, kind: "MONTH_SETTLEMENT", reason: "QA month settled", actorId: admin.id, actorName: admin.name } });
    await assert.rejects(() => reviewBankDay(head, early.id, approvedEarly.revision, { intervals: earlyIntervals, kind: "NORMAL", morningOnly: false, lunchMinutes: 60, lunchAfter: 0, notes: "QA", reason: "QA closed month" }), /liquidado pelo RH/);
    await assert.rejects(() => approveBankDays(head, [{ id: early.id, revision: approvedEarly.revision }]), /liquidado pelo RH/);
    await assert.rejects(() => adjustBank(head, member.id, "2026-01-23", "01:00", "QA closed month", randomUUID()), /liquidado pelo RH/);
    assert.deepEqual(await db.attendanceDay.findUniqueOrThrow({ where: { id: early.id } }), approvedEarly);
    await db.timeBankMovement.create({ data: { userId: member.id, day: "2026-12-15", minutes: 0, kind: "MONTH_SETTLEMENT", reason: "QA month settled", actorId: admin.id, actorName: admin.name } });
    const closedImport = await previewAttendance(head, file("17:40"), from, to);
    await assert.rejects(() => confirmAttendance(head, closedImport.id), /liquidado pelo RH/);
    console.log("PASS: import preview/confirmation, idempotency, scoped permissions, pending balances, concurrent approval, negatives, separate early/late extras, holidays, reimports, revisions, rejection, opening cutoff, adjustment replay and immutable history. Only fixtures changed.");
  } finally {
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } });
    await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departmentIds } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
