import { loadEnvConfig } from "@next/env";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { approveBankDays, configureBank, confirmAttendance, previewAttendance, reconcileBankAutomation, recordBankPayment, reviewBankDay } from "@/lib/time-bank-service";
import { automaticBankActorId, readIntervals } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "bank-auto-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  try {
    async function user(suffix: string, role: "TICKET" | "BASIC") { const u = await db.user.create({ data: { name: tag + suffix, role, email: "", password: randomBytes(32).toString("hex") } }); ids.push(u.id); return u; }
    const head = await user("head", "TICKET"), member = await user("member", "BASIC"), foreign = await user("foreign", "TICKET");
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departments.push(department.id);
    const code = "QA" + randomBytes(5).toString("hex").toUpperCase(); await db.user.update({ where: { id: member.id }, data: { departmentId: department.id, attendanceCode: code } });
    await configureBank(head, member.id, 0, "lunch", { lunchMinutes: 30, reason: "QA lunch" });
    function source(high = "17:01") {
      const book = XLSX.utils.book_new(), normal = (day: string, end: string) => [day, "08:00", "12:00", "12:30", end];
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[code + " - " + member.name], ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."], normal("02-03-2026", "16:39"), normal("03-03-2026", "16:40"), normal("04-03-2026", "17:00"), normal("05-03-2026", high), normal("06-03-2026", "16:29"), ["07-03-2026"], ["08-03-2026", "08:00", "08:05"], ["09-03-2026", "08:00"], ["10-03-2026", null, null, null, null, null, null, null, null, null, null, null, null, null, "Férias"]]), "Sheet1");
      return [{ name: "auto.xlsx", bytes: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) }];
    }
    const preview = await previewAttendance(head, source(), "2026-03-01", "2026-03-31");
    const imported = await confirmAttendance(head, preview.id); assert.equal(imported.changed, 9); assert.equal(imported.automatic, 6);
    const day = (date: string) => db.attendanceDay.findUniqueOrThrow({ where: { userId_day: { userId: member.id, day: date } } });
    const sum = async () => (await db.timeBankMovement.aggregate({ where: { userId: member.id, kind: "DAY" }, _sum: { minutes: true } }))._sum.minutes ?? 0;
    assert.equal(await sum(), 45);
    assert.equal((await day("2026-03-07")).kind, "REST"); assert.equal((await day("2026-03-07")).approvedById, automaticBankActorId);
    assert.equal((await day("2026-03-02")).approvedMinutes, 0); assert.equal((await day("2026-03-03")).approvedMinutes, 10); assert.equal((await day("2026-03-04")).approvedMinutes, 30);
    for (const date of ["2026-03-05", "2026-03-06", "2026-03-09"]) assert.equal((await day(date)).status, "PENDING");
    assert.equal((await confirmAttendance(head, preview.id)).changed, 0); assert.equal(await sum(), 45);
    await recordBankPayment(head, member.id, "2026-03-31", "01:00", "QA paid", randomUUID());
    let high = await day("2026-03-05"); await reviewBankDay(head, high.id, high.revision, { intervals: readIntervals(high.intervals), kind: high.kind, morningOnly: false, lunchMinutes: 30, lunchAfter: 0, notes: "", reason: "QA review" }); high = await day(high.day);
    assert.equal(high.status, "READY"); await approveBankDays(head, [{ id: high.id, revision: high.revision }]); assert.equal(await sum(), 76);
    for (const [date, end] of [["2026-03-11", "16:30"], ["2026-03-12", "16:40"]]) await db.attendanceDay.create({ data: { userId: member.id, day: date, raw: {}, rawHash: randomUUID(), sourceName: "legacy.xlsx", importId: preview.id, lunchMinutes: 30, lunchAfter: 0, intervals: [{ start: "08:00", end: "12:00", returned: false }, { start: "12:30", end, returned: false }] } });
    await assert.rejects(() => reconcileBankAutomation(foreign, member.id), /fora do teu departamento/);
    assert.equal((await reconcileBankAutomation(head, member.id)).automatic, 2); assert.equal(await sum(), 86);
    assert.equal((await reconcileBankAutomation(head, member.id)).automatic, 0); assert.equal(await sum(), 86);
    const modified = await previewAttendance(head, source("16:45"), "2026-03-01", "2026-03-31");
    assert.equal((await confirmAttendance(head, modified.id)).automatic, 0);
    high = await day("2026-03-05"); assert.equal(high.status, "PENDING"); assert.equal(high.approvedMinutes, 31); assert.equal(await sum(), 86);
    await reviewBankDay(head, high.id, high.revision, { intervals: readIntervals(high.intervals), kind: high.kind, morningOnly: false, lunchMinutes: 30, lunchAfter: 0, notes: "", reason: "QA corrected source" }); high = await day(high.day);
    assert.equal(high.status, "READY"); await approveBankDays(head, [{ id: high.id, revision: high.revision }]); assert.equal(await sum(), 70);
    const broken = await day("2026-03-09");
    await reviewBankDay(head, broken.id, broken.revision, { intervals: [{ start: "08:00", end: "12:00", returned: false }, { start: "12:30", end: "16:30", returned: false }], kind: "NORMAL", morningOnly: false, lunchMinutes: 30, lunchAfter: 0, notes: "", reason: "QA fix missing punch" });
    assert.equal((await day(broken.day)).status, "APPROVED"); assert.equal(await sum(), 70);
    const paid = await db.timeBankMovement.findMany({ where: { userId: member.id, kind: "PAYMENT" } }); assert.equal(paid.length, 1); assert.equal(paid[0].minutes, -60);
    const multiBook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(multiBook, XLSX.utils.aoa_to_sheet([[code + " - " + member.name], ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."], ["13-03-2026", "07:00", "09:00", "10:00", "12:00", "12:20", "16:30"], ["14-03-2026", "08:00", "08:02", "08:10", "08:13", "08:20", "08:25"]]), "Sheet1");
    const multiPreview = await previewAttendance(head, [{ name: "multiple-breaks.xlsx", bytes: XLSX.write(multiBook, { type: "buffer", bookType: "xlsx" }) }], "2026-03-01", "2026-03-31");
    const multiImport = await confirmAttendance(head, multiPreview.id); assert.equal(multiImport.changed, 2); assert.equal(multiImport.automatic, 1);
    const multiple = await day("2026-03-13"); assert.equal(multiple.lunchAfter, null); assert.equal(multiple.status, "PENDING"); assert.equal(multiple.proposedMinutes, null); assert.equal((await day("2026-03-14")).approvedMinutes, 10); assert.equal(await sum(), 80);
    await assert.rejects(() => approveBankDays(head, [{ id: multiple.id, revision: multiple.revision }]), /ainda não está revisto/);
    await reviewBankDay(head, multiple.id, multiple.revision, { intervals: readIntervals(multiple.intervals), kind: "NORMAL", morningOnly: false, lunchMinutes: 30, lunchAfter: 1, notes: "QA confirmed midday lunch", reason: "QA distinct morning break and lunch" });
    assert.equal((await day(multiple.day)).status, "APPROVED"); assert.equal((await day(multiple.day)).approvedMinutes, 0); assert.equal(await sum(), 80);
    assert.equal((await confirmAttendance(head, multiPreview.id)).changed, 0);
    console.log("PASS: automatic thresholds, scoped reconciliation, duplicate protection, preserved approvals/payments, multiple weekday gaps require explicit lunch review, weekend periods count fully. Fixtures only.");
  } finally {
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } }); await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } }); await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } }); await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } }); await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departments } } }); await db.user.deleteMany({ where: { id: { in: ids } } }); await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
