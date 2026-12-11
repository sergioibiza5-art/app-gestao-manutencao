import { loadEnvConfig } from "@next/env";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { recordBankPayment } from "@/lib/time-bank-service";
import { bankTime, decimalBankMinutes } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const source = process.env.BANK_PAID_SOURCE || "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/HORAS RH_Produção_10.2026.xlsx";
const mapped = [
  ["50", "Ana Mafalda Meneses Costa"], ["60", "Ermelinda Mª de Almeida Barbosa de Sousa"],
  ["65", "Marta Filipa de Sousa Pinto"], ["67", "Ezequiel Luís Morais da Silva"],
  ["88", "Catarina Isabel Sousa Magalhães"], ["1001", "Ana Mª Ferreira de Sousa"],
  ["1002", "Susana Glória de Jesus Pereira"], ["1005", "Eugénia Carina Oliveira da Rocha"],
  ["1016", "Nilza Rocha da Silva Cruz"], ["1017", "Luisa Manuela Ferrás Moreira"],
  ["1018", "Sara Maria de Castro Ribeiro"], ["1021", "Célia Agostinha da Silva Ribeiro"],
  ["1025", "Vítor José Sousa Leitão"], ["1027", "Sandra Marina Sousa Silva Monteiro"],
];
const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
const uuid = (key: string) => { const h = createHash("sha256").update(key).digest("hex").slice(0, 32); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
async function main() {
  const db = getPrisma();
  try {
    const bytes = readFileSync(source), hash = createHash("sha256").update(bytes).digest("hex"), book = XLSX.read(bytes, { type: "buffer" });
    const sheet = book.Sheets.Folha1; if (!sheet) throw new Error("Folha1 indisponível.");
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, range: 0 });
    const header = grid.findIndex(r => r[0] === "Nome" && typeof r[4] === "number"); if (header < 0) throw new Error("Cabeçalho RH indisponível.");
    const department = await db.department.findUniqueOrThrow({ where: { nameKey: "produção" }, select: { id: true } });
    const users = await db.user.findMany({ where: { departmentId: department.id }, select: { id: true, name: true, attendanceCode: true } });
    const payments: { userId: string; name: string; code: string; period: string; day: string; minutes: number; hours: string; raw: string; cell: string; reason: string; requestId: string }[] = [];
    const deferred: { sourceName: string; minutes: number }[] = [];
    const found = new Set<string>();
    for (let r = header + 1; r < grid.length; r++) {
      const row = grid[r], sourceName = String(row[0] || "").trim(); if (!sourceName) continue;
      const mapping = mapped.find(m => normal(m[1]) === normal(sourceName)), person = mapping ? users.find(u => u.attendanceCode === mapping[0]) : undefined;
      if (mapping && found.has(mapping[0])) throw new Error("Colaborador duplicado na origem.");
      if (mapping) found.add(mapping[0]);
      let ignoredMinutes = 0;
      for (let c = 4; c <= 8; c++) {
        const value = row[c]; if (value == null || String(value).trim() === "") continue;
        const raw = String(value).trim(), match = raw.match(/^(\d+(?:[.,]\d+)?)\s*h?(?:\s+(.+))?$/i);
        if (!match) throw new Error(`Horas pagas inválidas na célula ${XLSX.utils.encode_cell({ r, c })}.`);
        const minutes = decimalBankMinutes(match[1]); if (!minutes) continue;
        if (!person) { ignoredMinutes += minutes; continue; }
        const stamp = XLSX.SSF.parse_date_code(Number(grid[header][c])); if (!stamp || stamp.y !== 2026) throw new Error("Mês de pagamento inválido.");
        const period = `${stamp.y}-${String(stamp.m).padStart(2, "0")}`, day = new Date(Date.UTC(stamp.y, stamp.m, 0)).toISOString().slice(0, 10), cell = XLSX.utils.encode_cell({ r, c });
        const reason = `Vencimento ${period}; HORAS RH_Produção_10.2026.xlsx, Folha1!${cell}; origem ${raw}; horas decimais confirmadas; último dia do mês como data de registo.${match[2] ? " Outro contrato incluído por indicação do responsável." : ""} SHA256 ${hash}`;
        payments.push({ userId: person.id, name: person.name, code: mapping![0], period, day, minutes, hours: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`, raw, cell, reason, requestId: uuid(`rh-production-paid-2026-v1:${mapping![0]}:${period}`) });
      }
      if (ignoredMinutes) deferred.push({ sourceName, minutes: ignoredMinutes });
    }
    if (new Set(payments.map(p => p.requestId)).size !== payments.length) throw new Error("Pagamento repetido por colaborador/mês.");
    const totals = users.map(u => ({ name: u.name, code: u.attendanceCode, minutes: payments.filter(p => p.userId === u.id).reduce((s, p) => s + p.minutes, 0) })).filter(p => p.minutes);
    console.log(JSON.stringify({ payments: payments.length, people: totals.map(p => ({ ...p, hours: bankTime(p.minutes) })), totalMinutes: payments.reduce((s, p) => s + p.minutes, 0), deferred }));
    if (!process.argv.includes("--apply")) return;
    if (payments.length !== 22 || payments.reduce((s, p) => s + p.minutes, 0) !== 8709) throw new Error("A tabela mudou face aos 22 pagamentos conferidos (145h09). Rever antes de aplicar.");
    if (!["--confirmed-decimal", "--include-other-contract", "--month-end"].every(flag => process.argv.includes(flag))) throw new Error("Faltam as confirmações do responsável sobre decimais, outro contrato e data de registo.");
    const actor = await db.user.findFirstOrThrow({ where: { id: process.env.ATTENDANCE_ACTOR_ID || "missing", role: "ADMIN", active: true, productionCoordinator: false }, select: { id: true, name: true, role: true, productionCoordinator: true } });
    const previous = await db.timeBankMovement.findMany({ where: { requestId: { in: payments.map(p => p.requestId) } } });
    for (const old of previous) {
      const p = payments.find(p => p.requestId === old.requestId)!;
      if (old.kind !== "PAYMENT" || old.userId !== p.userId || old.day !== p.day || old.minutes !== -p.minutes || old.reason !== "Pagamento de horas: " + p.reason) throw new Error("A origem de um pagamento já registado mudou. Rever antes de lançar qualquer diferença.");
    }
    for (const p of payments) await recordBankPayment(actor, p.userId, p.day, p.hours, p.reason, p.requestId, department.id);
    console.log(`Registados ${payments.length - previous.length} pagamentos novos; ${previous.length} já existentes. Apenas Produção. Picagens e horas trabalhadas mantidas.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
