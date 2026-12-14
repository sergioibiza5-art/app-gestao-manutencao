import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { reviewBankDay, approveBankDays } from "@/lib/time-bank-service";
import { readIntervals } from "@/lib/time-bank";
import { parseAttendance } from "@/lib/attendance-import";

loadEnvConfig(process.cwd());
const dir = "outputs/itime-audit-20261214";
const folder = "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/";
const manualFile = folder + "Horas extra-Compensação Produção 2026..xlsx";
const rhFile = folder + "HORAS RH_Produção_10.2026.xlsx";
const proposal = JSON.parse(readFileSync(`${dir}/staff-reconciliation-proposals.json`, "utf8")) as {
  declared: { code: string; kind: string; minutes: number; day: string; sheet: string; cell: string }[];
};
const candidates = proposal.declared.filter(d => d.kind === "debit" && d.minutes === 480)
  .map(d => ({ code: d.code, day: d.day, file: manualFile, sheet: d.sheet, cell: d.cell, context: "Horas em falta / compensação: dia completo" }));
candidates.push(...[
  { code: "1002", day: "2026-10-22", cell: "K17", context: "8h Neg 22/10" },
  { code: "1002", day: "2026-11-06", cell: "L17", context: "8h Neg 06/11" },
  ...["26", "27", "30"].map(d => ({ code: "89", day: `2026-11-${d}`, cell: "K14:M14", context: "24 horas negativas; 26, 27 e 30/11; folga" })),
].map(d => ({ ...d, file: rhFile, sheet: "Folha1" })));
const pointRoot = "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime/";
const sourceOnly = [
  { code: "88", days: ["2026-09-03", "2026-09-04", "2026-09-07"], file: "Ponto_Set2026/Ponto_Prod_set2026.htm" },
  { code: "50", days: ["2026-06-23"], file: "Ponto_Jun2026/Ponto_Produção_jun.2026.htm" },
  { code: "1002", days: ["2026-06-09"], file: "Ponto_Jun2026/Ponto_Produção_jun.2026.htm" },
  { code: "67", days: ["2026-03-23"], file: "Ponto_Março2026/Ponto_producao_mar.2026.htm" },
];
for (const spec of sourceOnly) {
 const file = pointRoot + spec.file;
 const rows = parseAttendance(readFileSync(file), spec.file.split("/").at(-1)!);
 for (const day of spec.days) {
  const row = rows.find(r => r.code === spec.code && r.day === day); assert(row);
  assert.equal(row.intervals.length, 0); assert.equal(row.raw.justified, "08:00");
  assert.match(row.raw.observation, /folga extra|horas.*compens|compens.*horas/i);
  candidates.push({ code: spec.code, day, file, sheet: row.raw.sheet, cell: `linha ${row.raw.row}`, context: row.raw.observation + "; 08:00; sem picagens" });
 }
}
async function main() {
  const db = getPrisma();
  try {
    const sources = [manualFile, rhFile].map(file => { const bytes = readFileSync(file); return { file, sha256: createHash("sha256").update(bytes).digest("hex"), book: XLSX.read(bytes, { type: "buffer" }) }; });
    const rh = sources[1].book.Sheets.Folha1;
    assert.match(String(rh.K17.v), /8h.*22\/10/);
    assert.match(String(rh.L17.v), /8h.*06\/11/);
    assert.match(String(rh.K14.v), /24.*negativas/i);
    assert.match(String(rh.L14.v), /26.*27.*30\/11/);
    assert.match(String(rh.M14.v), /folga/i);
    for (const c of candidates.filter(c => c.file === manualFile)) {
      assert.equal(Math.round(Number(sources[0].book.Sheets[c.sheet][c.cell].v) * 1440), 480);
    }
    assert.equal(candidates.length, 20);
    const actor = await db.user.findFirstOrThrow({ where: { id: "cmq0q7etd0000usv3c8qps25y", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    const people = await db.user.findMany({ where: { attendanceCode: { in: candidates.map(c => c.code) }, departmentId: { not: null } }, select: { id: true, name: true, attendanceCode: true } });
    const ids = people.map(p => p.id);
    const beforeDays = await db.attendanceDay.findMany({ where: { userId: { in: ids } } });
    const beforeMovements = await db.timeBankMovement.findMany({ where: { userId: { in: ids } } });
    const plans = candidates.map(c => {
      const person = people.find(p => p.attendanceCode === c.code); assert(person);
      const day = beforeDays.find(d => d.userId === person.id && d.day === c.day); assert(day);
      assert.equal(readIntervals(day.intervals).length, 0, `Existem picagens: ${person.name} ${c.day}`);
      const already = day.kind === "COMPENSATION" && day.status === "APPROVED" && day.approvedMinutes === -480;
      if (!already) assert.equal(day.approvedMinutes, 0);
      assert(!beforeMovements.some(m => m.userId === person.id && m.day === c.day && m.kind === "ADJUSTMENT"), "Verificar ajuste independente no mesmo dia");
      return { ...c, person, id: day.id, revision: day.revision, already, before: day };
    });
    const apply = process.argv.includes("--apply");
    if (!apply) { console.log(JSON.stringify(plans.map(p => ({ name: p.person.name, day: p.day, kind: p.before.kind, raw: p.before.raw, already: p.already })), null, 2)); return; }
    assert(process.argv.includes("--documented-full-days"));
    const baseline = `${dir}/full-compensations-additional-baseline.json`;
    if (!existsSync(baseline)) writeFileSync(baseline, JSON.stringify({ createdAt: new Date(), sources: sources.map(({ file, sha256 }) => ({ file, sha256 })), beforeDays, beforeMovements, plans }, null, 2));
    for (const p of plans.filter(p => !p.already)) {
      const reason = `Acerto histórico autorizado: ${p.file}; ${p.sheet}!${p.cell}; ${p.context}. Sem alteração das picagens originais.`;
      await reviewBankDay(actor, p.id, p.revision, { intervals: [], kind: "COMPENSATION", morningOnly: false, lunchMinutes: p.before.lunchMinutes, lunchAfter: null, notes: p.before.notes, reason });
      const ready = await db.attendanceDay.findUniqueOrThrow({ where: { id: p.id } });
      assert.equal(ready.proposedMinutes, -480);
      await approveBankDays(actor, [{ id: ready.id, revision: ready.revision }]);
    }
    const afterDays = await db.attendanceDay.findMany({ where: { userId: { in: ids } } });
    const afterMovements = await db.timeBankMovement.findMany({ where: { userId: { in: ids } } });
    for (const old of beforeMovements) assert.deepEqual(afterMovements.find(m => m.id === old.id), old);
    for (const old of beforeDays) {
      const current = afterDays.find(d => d.id === old.id); assert(current);
      if (!plans.some(p => p.id === old.id && !p.already)) assert.deepEqual(current, old);
      assert.deepEqual(current.raw, old.raw); assert.equal(current.rawHash, old.rawHash);
      assert.deepEqual(current.intervals, old.intervals);
    }
    for (const p of plans) { const current = afterDays.find(d => d.id === p.id)!; assert.equal(current.approvedMinutes, -480); assert.equal(current.status, "APPROVED"); }
    const previous = existsSync(`${dir}/full-compensations-result.json`) ? JSON.parse(readFileSync(`${dir}/full-compensations-result.json`, "utf8")) as { changed: number; minutes: number } : { changed: 0, minutes: 0 };
    const result = { createdAt: new Date(), changed: previous.changed + plans.filter(p => !p.already).length, minutes: previous.minutes -480 * plans.filter(p => !p.already).length, additionalChanges: plans.filter(p => !p.already).length, paymentsPreserved: beforeMovements.filter(m => m.kind === "PAYMENT").length, days: plans.map(p => ({ name: p.person.name, code: p.code, day: p.day, minutes: -480, file: p.file, sheet: p.sheet, cell: p.cell })) };
    writeFileSync(`${dir}/full-compensations-result.json`, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally { await db.$disconnect(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
