import { loadEnvConfig } from "@next/env";
import { getPrisma } from "@/lib/prisma";
import { reconcileJanuaryLunch } from "@/lib/time-bank-service";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma();
  try {
    const where = { day: { gte: "2026-01-01", lte: "2026-01-31" }, OR: [{ lunchMinutes: null }, { lunchMinutes: { not: 60 } }] };
    const rows = await db.attendanceDay.findMany({ where: { ...where, status: { in: ["PENDING", "READY", "NEEDS_CONFIG"] } }, select: { userId: true } });
    const users = [...new Set(rows.map(r => r.userId))];
    console.log(JSON.stringify({ pendingDays: rows.length, people: users.length, approvedUntouched: await db.attendanceDay.count({ where: { ...where, status: "APPROVED" } }) }));
    if (!process.argv.includes("--apply")) return;
    const actor = await db.user.findFirstOrThrow({ where: { id: process.env.ATTENDANCE_ACTOR_ID || "missing", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    let changed = 0;
    for (const id of users) changed += await reconcileJanuaryLunch(actor, id);
    console.log(`Janeiro de 2026: ${changed} dias atualizados para 60 minutos. Regras automáticas aplicadas; aprovações anteriores preservadas.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
