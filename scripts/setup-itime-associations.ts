import { loadEnvConfig } from "@next/env";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getPrisma } from "@/lib/prisma";
import { parseAttendance } from "@/lib/attendance-import";

loadEnvConfig(process.cwd());
const root = process.env.ATTENDANCE_SOURCE_DIR || "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime";
const words = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/\s+/);
function nameMatches(short: string, full: string) {
  const expected = words(short), source = words(full);
  if (expected.length < 2) return false;
  let index = 0;
  for (const word of source) if (word === expected[index]) index++;
  return index === expected.length;
}
async function main() {
  const db = getPrisma();
  try {
    const sources = new Map<string, Set<string>>();
    for (const directory of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && d.name.startsWith("Ponto_"))) {
      for (const name of readdirSync(join(root, directory.name)).filter(n => /\.(html?|xlsx)$/i.test(n) && !n.startsWith("~$"))) {
        for (const row of parseAttendance(readFileSync(join(root, directory.name, name)), name)) {
          const names = sources.get(row.code) || new Set<string>(); names.add(row.name); sources.set(row.code, names);
        }
      }
    }
    const users = await db.user.findMany({ select: { id: true, name: true, username: true, attendanceCode: true, departmentId: true, updatedAt: true } });
    // Login number and source names must agree; names alone never establish an identity.
    const candidates = users.filter(p => p.departmentId && !p.attendanceCode && p.username && /^\d+$/.test(p.username) && sources.has(p.username) && [...sources.get(p.username)!].every(name => nameMatches(p.name, name)));
    for (const p of candidates) if (users.some(other => other.id !== p.id && (other.attendanceCode === p.username || other.username === p.username))) throw new Error("Associação ambígua. Nenhuma alteração efetuada.");
    console.log(JSON.stringify({ candidates: candidates.map(p => ({ name: p.name, code: p.username })), unassignedSourceCodes: [...sources.keys()].filter(code => !users.some(p => p.departmentId && (p.attendanceCode === code || candidates.some(c => c.id === p.id && c.username === code)))) }));
    if (!process.argv.includes("--apply")) return;
    const actorId = process.env.ATTENDANCE_ACTOR_ID;
    if (!actorId) throw new Error("Indica o administrador responsável em ATTENDANCE_ACTOR_ID.");
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
      const actor = await tx.user.findFirstOrThrow({ where: { id: actorId, active: true, role: "ADMIN", productionCoordinator: false }, select: { id: true, name: true } });
      for (const p of candidates.sort((a, b) => a.id.localeCompare(b.id))) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'), hashtext(${p.id}))`;
        const updated = await tx.user.updateMany({ where: { id: p.id, updatedAt: p.updatedAt, attendanceCode: null, username: p.username, departmentId: p.departmentId }, data: { attendanceCode: p.username } });
        if (updated.count !== 1) throw new Error("A atribuição mudou durante a confirmação. Nenhuma alteração efetuada.");
        await tx.timeBankEvent.create({ data: { userId: p.id, action: "N.º iTIME associado", reason: "Correção da associação: número do utilizador e nome confirmados nos relatórios iTIME de 2026. Sem importação de picagens ou alteração de saldos.", actorId: actor.id, actorName: actor.name, before: { attendanceCode: null }, after: { attendanceCode: p.username } } });
      }
    }, { timeout: 30000 });
    console.log(`Associados ${candidates.length} colaboradores. Picagens e saldos não alterados.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
