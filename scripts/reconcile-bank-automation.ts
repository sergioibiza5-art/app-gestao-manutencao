import { loadEnvConfig } from "@next/env";
import { getPrisma } from "@/lib/prisma";
import { assessBankDay, automaticBankActorId, readIntervals } from "@/lib/time-bank";
import { reconcileBankAutomation } from "@/lib/time-bank-service";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma();
  try {
    const rows = await db.attendanceDay.findMany({ where: { status: { in: ["PENDING", "READY", "NEEDS_CONFIG"] }, user: { departmentId: { not: null } } } });
    const candidates = rows.filter(r => (!r.approvedAt || r.approvedById === automaticBankActorId) && assessBankDay({ ...r, intervals: readIntervals(r.intervals) }).automatic);
    const configuration = rows.filter(r => assessBankDay({ ...r, intervals: readIntervals(r.intervals) }).configurationRequired);
    const toProcess = [...candidates, ...configuration.filter(r => r.status !== "NEEDS_CONFIG")];
    console.log(JSON.stringify({ pendingBefore: rows.length, automaticCandidates: candidates.length, configuration: configuration.length, people: new Set(toProcess.map(r => r.userId)).size, minutes: candidates.reduce((s, r) => s + (assessBankDay({ ...r, intervals: readIntervals(r.intervals) }).proposedMinutes ?? 0), 0), exceptions: rows.length - candidates.length - configuration.length }));
    if (!process.argv.includes("--apply")) return;
    const actor = await db.user.findFirstOrThrow({ where: { id: process.env.ATTENDANCE_ACTOR_ID || "missing", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    const before = await db.timeBankMovement.findMany({ where: { kind: { not: "DAY" } }, orderBy: { id: "asc" } });
    let automatic = 0, minutes = 0;
    for (const id of [...new Set(toProcess.map(r => r.userId))]) {
      const result = await reconcileBankAutomation(actor, id); automatic += result.automatic; minutes += result.minutes;
      console.log(JSON.stringify({ automaticSoFar: automatic, minutesSoFar: minutes }));
    }
    const after = await db.timeBankMovement.findMany({ where: { id: { in: before.map(m => m.id) } }, orderBy: { id: "asc" } });
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Os movimentos não diários mudaram durante a operação. Conferir antes de continuar.");
    console.log(`Tratados automaticamente ${automatic} dias; ${minutes} minutos adicionados. Pagamentos e ajustes anteriores preservados. Sem aprovação das exceções.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
