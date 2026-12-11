import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { assessBankDay, bankLunchForDate, bankTime, readIntervals } from "@/lib/time-bank";
import { approveBankDays, bankManageScope, reviewBankDay } from "@/lib/time-bank-service";
import { lisbonDay } from "@/lib/daily-maintenance";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma();
  try {
    const actor = await db.user.findFirstOrThrow({ where: { id: process.env.ATTENDANCE_ACTOR_ID || "missing", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    const rows = await db.attendanceDay.findMany({ where: { status: { in: ["PENDING", "READY"] }, proposedMinutes: { gt: 0 }, approvedAt: null, approvedMinutes: 0, day: { lte: lisbonDay(new Date()) }, user: bankManageScope(actor) }, include: { user: { select: { name: true } } }, orderBy: [{ userId: "asc" }, { day: "asc" }] });
    const eligible = rows.filter(row => {
      const result = assessBankDay({ ...row, intervals: readIntervals(row.intervals), lunchMinutes: bankLunchForDate(row.day, row.lunchMinutes) });
      return !("error" in result.calculation) && !result.calculation.reviewReason && result.calculation.debit === 0 && result.proposedMinutes === row.proposedMinutes;
    });
    const total = eligible.reduce((s, r) => s + r.proposedMinutes!, 0);
    console.log(JSON.stringify({ days: eligible.length, minutes: total, hours: bankTime(total), people: [...new Set(eligible.map(r => r.user.name))].map(name => ({ name, days: eligible.filter(r => r.user.name === name).length, minutes: eligible.filter(r => r.user.name === name).reduce((s, r) => s + r.proposedMinutes!, 0) })), excluded: rows.length - eligible.length }));
    if (!process.argv.includes("--apply")) return;
    if (!process.argv.includes("--all-imported-positives")) throw new Error("Confirma o âmbito de todos os funcionários importados.");
    const protectedBefore = await db.timeBankMovement.findMany({ where: { kind: { not: "DAY" } }, orderBy: { id: "asc" } });
    const reviewed: { id: string; revision: number }[] = [];
    for (const row of eligible) {
      await reviewBankDay(actor, row.id, row.revision, { intervals: readIntervals(row.intervals), kind: row.kind, morningOnly: row.morningOnly, justifiedMinutes: row.justifiedMinutes, lunchMinutes: row.lunchMinutes, lunchAfter: row.lunchAfter, notes: row.notes, reason: "Aprovação em conjunto das horas positivas de todos os funcionários importados, solicitada expressamente pelo administrador. Sem alteração das picagens; excluídos débitos, erros e aprovações anteriores." });
      const current = await db.attendanceDay.findUniqueOrThrow({ where: { id: row.id } });
      assert.equal(current.proposedMinutes, row.proposedMinutes);
      if (current.status === "READY") reviewed.push({ id: current.id, revision: current.revision });
      else assert.equal(current.status, "APPROVED");
    }
    for (let i = 0; i < reviewed.length; i += 25) await approveBankDays(actor, reviewed.slice(i, i + 25));
    const final = await db.attendanceDay.findMany({ where: { id: { in: eligible.map(r => r.id) } } });
    assert.equal(final.length, eligible.length);
    assert(final.every(r => r.status === "APPROVED" && r.approvedMinutes === eligible.find(old => old.id === r.id)!.proposedMinutes));
    const posted = await db.timeBankMovement.aggregate({ where: { dayId: { in: eligible.map(r => r.id) }, kind: "DAY" }, _sum: { minutes: true } });
    assert.equal(posted._sum.minutes ?? 0, total);
    const protectedAfter = await db.timeBankMovement.findMany({ where: { id: { in: protectedBefore.map(r => r.id) } }, orderBy: { id: "asc" } });
    assert.deepEqual(protectedAfter, protectedBefore);
    console.log(`Aprovados ${final.length} dias positivos: ${bankTime(total)}. Pagamentos e ajustes anteriores preservados. Sem aprovação de dias negativos ou incompletos.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
