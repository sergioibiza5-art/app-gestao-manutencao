import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseAttendance } from "@/lib/attendance-import";

const source = process.env.ATTENDANCE_MOVEMENTS_FILE || "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime/Ponto_Out2026/iTIMEweb_20261211T090940750Z.xlsx";
const bytes = readFileSync(source), book = XLSX.read(bytes, { type: "buffer" });
const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.Sheet1, { header: 1, defval: null }).slice(2);
const parsed = parseAttendance(bytes, "movements.xlsx");
assert.equal(parsed.length, rows.length);
for (let i = 0; i < rows.length; i++) {
  const raw = rows[i], day = parsed[i];
  assert.equal(day.code, String(raw[0]));
  assert.equal(day.name, String(raw[1]));
  assert.equal(day.day, raw[2]);
  assert.deepEqual(day.raw.punches, raw.slice(3, 11).map(value => String(value ?? "").trim()));
  assert.equal(day.raw.effective, String(raw[11] ?? ""));
  assert.equal(day.raw.observation, String(raw[12] ?? ""));
  assert.equal(day.raw.row, i + 3);
}
assert.deepEqual(parseAttendance(bytes, "movements.xlsx").map(d => d.rawHash), parsed.map(d => d.rawHash));
console.log(`PASS: ${parsed.length} linhas e ${new Set(parsed.map(d => d.code)).size} colaboradores reconciliados com o Excel original; picagens, datas e observações preservadas. Sem gravação de dados.`);
