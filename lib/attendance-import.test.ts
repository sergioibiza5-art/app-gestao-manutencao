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
