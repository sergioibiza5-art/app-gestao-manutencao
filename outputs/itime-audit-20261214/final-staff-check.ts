import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { parseAttendance } from "@/lib/attendance-import";
loadEnvConfig(process.cwd());
const out = "outputs/itime-audit-20261214";
async function main() {
 const db = getPrisma();
 try {
  const report = JSON.parse(readFileSync(`${out}/staff-reconciliation-proposals.json`, "utf8")) as { people: { id: string; name: string; code: string }[] };
  const baseline = JSON.parse(readFileSync(`${out}/november-import-baseline.json`, "utf8")) as { movements: { id: string; kind: string; minutes: number }[] };
  const ids = report.people.map(p => p.id);
  const days = await db.attendanceDay.findMany({ where: { userId: { in: ids }, day: { gte: "2026-01-01", lte: "2026-11-30" } } });
  const moves = await db.timeBankMovement.findMany({ where: { userId: { in: ids } } });
  const root = "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime";
  const source: ReturnType<typeof parseAttendance> = [];
  for (const dir of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== "Obsoleto")) {
   for (const file of readdirSync(join(root, dir.name)).filter(f => /\.(htm|xlsx)$/.test(f))) source.push(...parseAttendance(readFileSync(join(root, dir.name, file)), file));
  }
  for (const d of days) {
   const person = report.people.find(p => p.id === d.userId)!;
   const row = source.find(r => r.code === person.code && r.day === d.day); assert(row);
   assert.equal(d.rawHash, row.rawHash);
   assert.deepEqual((d.raw as { punches: string[] }).punches, row.raw.punches);
   const posted = moves.filter(m => m.dayId === d.id && m.kind === "DAY").reduce((n, m) => n + m.minutes, 0);
   assert.equal(posted, d.approvedMinutes, `Divergencia no movimento diario: ${person.name} ${d.day}`);
  }
  for (const old of baseline.movements) {
   const current = moves.find(m => m.id === old.id); assert(current);
   assert.deepEqual(JSON.parse(JSON.stringify(current)), old, "Movimento anterior alterado");
  }
  const namedCompensations = days.filter(d => /folga extra|compensa/i.test(String((d.raw as { observation?: string }).observation ?? ""))).map(d => ({ name: report.people.find(p => p.id === d.userId)!.name, day: d.day, kind: d.kind, approved: d.approvedMinutes, raw: d.raw, intervals: d.intervals, status: d.status }));
  const saved = { checkedAt: new Date().toISOString(), checkedDays: days.length, sourceRows: source.length, rawDifferences: 0, dailyLedgerDifferences: 0, protectedMovements: baseline.movements.length, protectedPayments: baseline.movements.filter(m => m.kind === "PAYMENT").length, namedCompensations };
  writeFileSync(`${out}/final-staff-check.json`, JSON.stringify(saved, null, 2));
  console.log(JSON.stringify({ ...saved, namedCompensations: namedCompensations.map(({ name, day, kind, approved, status }) => ({ name, day, kind, approved, status })) }, null, 2));
 } finally { await db.$disconnect(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
