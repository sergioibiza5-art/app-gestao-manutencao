import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseAttendance } from "./attendance-import";
function file(rows: unknown[][]) {
  const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return XLSX.write(w, { type: "buffer", bookType: "xlsx" });
}
const header = ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."];
test("typed iTIME parsing ignores exported totals for calculation and preserves source", () => {
  const result = parseAttendance(file([["25 - Sergio Cardoso"], header, [" 11-12-2026", "08:00", "12:00../", "12:30", "16:30", null, null, null, null, "99:00", "", "", "", "99:00", ""], ["12-12-2026", 0.5, 0.75]]), "test.xlsx");
  assert.equal(result.length, 2); assert.equal(result[0].code, "25");
  assert.equal(result[0].intervals[0].end, "12:00"); assert(result[0].raw.annotation);
  assert.equal(result[0].raw.sourceExtras, "99:00"); assert.equal(result[1].kind, "REST");
  assert.deepEqual(result[1].intervals[0], { start: "12:00", end: "18:00", returned: false });
});
test("holiday and justified absence notes, missing punches and duplicates are handled explicitly", () => {
  const result = parseAttendance(file([["25 - Person"], header, ["08-12-2026", null, null, null, null, null, null, null, null, null, null, null, null, null, "Feriado"], ["09-12-2026", "08:00"]]), "test.xlsx");
  assert.equal(result[0].kind, "HOLIDAY"); assert.equal(result[1].intervals[0].end, "");
  assert.throws(() => parseAttendance(file([["25 - Person"], header, ["09-12-2026"], ["09-12-2026"]]), "test.xlsx"));
  assert.throws(() => parseAttendance(new Uint8Array([0, 1]), "test.xlsx"));
});
test("partial absences retain their duration and missing absence columns reject the format", () => {
  const rows = [["25 - Person"], header, ["09-12-2026", "08:00", "14:00", null, null, null, null, null, null, null, "01:00"]];
  const day = parseAttendance(file(rows), "test.xlsx")[0];
  assert.equal(day.kind, "EXEMPT"); assert.equal(day.justifiedMinutes, 60);
  assert.throws(() => parseAttendance(file([["25 - Person"], header.slice(0, 10), ["09-12-2026"]]), "test.xlsx"), /colunas/);
});
const movementHeader = ["NÚMERO ", "NOME ", "DATA ", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "TEMPO PRESENTE", "OBS."];
const movementRow = (code: unknown, name: string, day: unknown, note = "") => [code, name, day, "08:05", "12:05", "12:35", "16:45", null, null, null, null, "99:00", note];
test("flat iTIME Movimentos identifies each row, preserves source rows and ignores source totals", () => {
  const rows = [["iTIMEweb - Movimentos"], movementHeader, movementRow(50, "Mafalda Costa", "2026-10-01"), movementRow("60", "Ermelinda Sousa", "2026-10-01"), movementRow(50, "Mafalda Costa", "2026-10-02", "Folga")];
  const result = parseAttendance(file(rows), "movements.xlsx");
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(d => d.code), ["50", "60", "50"]);
  assert.equal(result[1].name, "Ermelinda Sousa");
  assert.equal(result[0].day, "2026-10-01");
  assert.equal(result[0].raw.row, 3);
  assert.equal(result[0].raw.effective, "99:00");
  assert.equal(result[0].raw.sourceExtras, "");
  assert.deepEqual(result[0].raw.punches, ["08:05", "12:05", "12:35", "16:45", "", "", "", ""]);
  assert.equal(result[2].kind, "REST");
  for (const [note, kind] of [["Feriado", "HOLIDAY"], ["Férias", "EXEMPT"], ["Baixa", "EXEMPT"]]) assert.equal(parseAttendance(file([movementHeader, movementRow(50, "Person", "2026-10-01", note)]), "m.xlsx")[0].kind, kind);
});
test("flat movements reject missing identities, bad dates/headers and duplicate person-days", () => {
  for (const row of [movementRow(null, "Person", "2026-10-01"), movementRow(50, "", "2026-10-01"), movementRow(50, "Person", "2026-02-30"), movementRow(50, "Person", "bad date")]) assert.throws(() => parseAttendance(file([movementHeader, row]), "m.xlsx"));
  assert.throws(() => parseAttendance(file([movementHeader.slice(0, 12), movementRow(50, "Person", "2026-10-01")]), "m.xlsx"), /Formato/);
  const row = movementRow(50, "Person", "2026-10-01");
  assert.throws(() => parseAttendance(file([movementHeader, row, row]), "m.xlsx"), /repetida/);
});
