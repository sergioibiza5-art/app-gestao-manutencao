import { loadEnvConfig } from "@next/env";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { configureBank } from "@/lib/time-bank-service";
import { bankTime } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const source = process.env.BANK_OPENING_2025_FILE || "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/Horas extra-Compensação Produção 2026..xlsx";
const selected = [["Ana Maria", "1001"], ["Ermelinda", "60"], ["Eugénia", "1005"], ["Ezequiel", "67"], ["Marta", "65"], ["Susana", "1002"], ["Mafalda", "50"]];
function year(cell?: XLSX.CellObject) {
  if (!cell || cell.v == null || cell.v === "") return null;
  if (typeof cell.v === "number") return cell.v === 2025 ? 2025 : XLSX.SSF.parse_date_code(cell.v)?.y ?? null;
  return Number(String(cell.v).match(/\b(20\d{2})\b/)?.[1]) || null;
}
function minutes(cell?: XLSX.CellObject) {
  if (!cell || cell.f || typeof cell.v !== "number") throw new Error("Duração de 2025 em falta ou dependente de fórmula; confirmar a origem.");
  const value = cell.v * 1440, rounded = Math.round(value);
  if (value < 0 || !Number.isSafeInteger(rounded) || Math.abs(value - rounded) > 0.000001) throw new Error("Duração de 2025 inválida ou com segundos não confirmados.");
  return rounded;
}
async function main() {
  const bytes = readFileSync(source), hash = createHash("sha256").update(bytes).digest("hex"), book = XLSX.read(bytes, { type: "buffer" });
  const report = selected.map(([sheet, code]) => {
    const matches = book.SheetNames.filter(n => n.trim() === sheet); if (matches.length !== 1) throw new Error(`Folha ${sheet} em falta ou ambígua.`);
    const ws = book.Sheets[matches[0]], range = XLSX.utils.decode_range(ws["!ref"] || "A1");
    const entries: { dateCell: string; hoursCell: string; label: string; minutes: number; credit: boolean }[] = [];
    for (let r = 3; r <= range.e.r + 1; r++) {
      for (const [dateColumn, hoursColumn, credit] of [["A", "C", false], ["E", "G", true]] as const) {
        if (year(ws[dateColumn + r]) !== 2025) continue;
        entries.push({ dateCell: dateColumn + r, hoursCell: hoursColumn + r, label: String(ws[dateColumn + r].w || ws[dateColumn + r].v), minutes: minutes(ws[hoursColumn + r]), credit });
      }
    }
    if (!entries.length) throw new Error(`Sem dados de 2025 em ${sheet}.`);
    const credit = entries.filter(e => e.credit).reduce((s, e) => s + e.minutes, 0), debit = entries.filter(e => !e.credit).reduce((s, e) => s + e.minutes, 0);
    return { sheet, code, credit, debit, balance: credit - debit, display: bankTime(credit - debit), entries };
  });
  console.log(JSON.stringify({ through: "2025-12-31", report, totalMinutes: report.reduce((s, r) => s + r.balance, 0) }));
  if (!process.argv.includes("--apply")) return;
  if (!process.argv.includes("--mafalda-complete")) throw new Error("Falta confirmar que 49h35 da Mafalda inclui dezembro de 2025.");
  const db = getPrisma();
  try {
    const actor = await db.user.findFirstOrThrow({ where: { id: process.env.ATTENDANCE_ACTOR_ID || "missing", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    const users = await db.user.findMany({ where: { attendanceCode: { in: report.map(r => r.code) }, departmentId: { not: null } }, select: { id: true, attendanceCode: true, timeBankProfile: true } });
    for (const r of report) {
      const p = users.find(p => p.attendanceCode === r.code); if (!p) throw new Error(`Associação indisponível: ${r.code}.`);
      if (p.timeBankProfile?.openingMinutes != null && (p.timeBankProfile.openingMinutes !== r.balance || p.timeBankProfile.openingThrough !== "2025-12-31")) throw new Error(`Já existe outro saldo para ${r.code}. Nenhum saldo anterior será substituído.`);
    }
    let changed = 0;
    for (const r of report) {
      const p = users.find(p => p.attendanceCode === r.code)!;
      if (p.timeBankProfile?.openingMinutes === r.balance && p.timeBankProfile.openingThrough === "2025-12-31") continue;
      const value = `${r.balance < 0 ? "-" : ""}${Math.floor(Math.abs(r.balance) / 60)}:${String(Math.abs(r.balance) % 60).padStart(2, "0")}`;
      await configureBank(actor, p.id, p.timeBankProfile?.revision ?? 0, "opening", { through: "2025-12-31", amount: value, reason: `Saldo de 2025 no ficheiro Horas extra-Compensação Produção 2026; folha ${r.sheet}, células ${r.entries.map(e => e.hoursCell).join(", ")}; créditos menos horas em falta. Sem valores de 2026.${r.sheet === "Mafalda" ? " Dezembro completo confirmado pelo responsável: 49h35." : ""} SHA256 ${hash}` });
      changed++;
    }
    console.log(`Registados ${changed} saldos anteriores até 31/12/2025. Sem importação de movimentos de 2026.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
