import test from "node:test";
import assert from "node:assert/strict";
import { parseAttendance } from "./attendance-import";
import { calculateBankDay } from "./time-bank";
import { attendanceHtmlFixture } from "../scripts/fixtures/attendance-html";
const people = [{ code: "50", name: "Mafalda Costa", days: [{ date: "01/09/2026 (ter.)", punches: ["08:00", "12:00", "12:30", "16:40"] }] }, { code: "1021", name: "Célia Ribeiro", days: [{ date: "* 02/09/2026 (qua.)", punches: ["08:00", "12:00"], justified: "04:00", observation: "Ausência justificada" }] }];
const parse = (s: string, name = "test.htm") => parseAttendance(new TextEncoder().encode(s), name);
test("HTM reads multiple people, merged headers, hidden columns, dates and ignores summary totals", () => {
  const rows = parse(attendanceHtmlFixture(people));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Mafalda Costa"); assert.equal(rows[0].code, "50"); assert.equal(rows[0].day, "2026-09-01");
  assert.equal(rows[0].raw.effective, "99:00"); assert.equal(rows[0].raw.report?.currentBalance, "99:00");
  assert.equal(rows[0].raw.report?.authorizedExtras["1ªH"], "99:00");
  assert.equal(calculateBankDay({ ...rows[0], morningOnly: false, lunchMinutes: 30, lunchAfter: 0 }).delta, 10);
  assert.equal(rows[1].name, "Célia Ribeiro"); assert.equal(rows[1].justifiedMinutes, 240); assert.equal(rows[1].kind, "EXEMPT"); assert(rows[1].raw.annotation);
});
test("Windows-1252 and UTF-16 reports preserve Portuguese text and entities", () => {
  const s = attendanceHtmlFixture(people);
  const windows = Buffer.from(s.replace("charset=utf-8", "charset=windows-1252"), "latin1");
  assert.equal(parseAttendance(windows, "test.HTM")[1].name, "Célia Ribeiro");
  const utf16 = Buffer.concat([Buffer.from([255, 254]), Buffer.from(s, "utf16le")]);
  assert.equal(parseAttendance(utf16, "test.html")[1].notes, "Ausência justificada");
});
test("HTM missing punches stay incomplete; malformed dates/columns and duplicate days are rejected", () => {
  const row = parse(attendanceHtmlFixture([{ code: "50", name: "Person", days: [{ date: "01/09/2026", punches: ["08:00"] }] }]))[0];
  assert.equal(row.intervals[0].end, "");
  assert.throws(() => calculateBankDay({ ...row, morningOnly: true, lunchAfter: null, lunchMinutes: 30 }));
  assert.throws(() => parse(attendanceHtmlFixture(people).replace("01/09/2026", "99/09/2026")));
  assert.throws(() => parse(attendanceHtmlFixture(people).replace("<TD>Justificadas</TD>", "<TD>Outra</TD>")), /colunas/);
  assert.throws(() => parse(attendanceHtmlFixture([people[0], people[0]])), /repetida/);
  assert.throws(() => parse("<html>not an iTIME report</html>"));
  assert.throws(() => parse(attendanceHtmlFixture(people).replace("colspan=8", "colspan=999999")));
});
test("scripts/templates are not executed or interpreted as attendance; hash is stable on repeat", () => {
  const s = attendanceHtmlFixture(people).replace("<body>", '<body><script>globalThis.bankAttack=true; "<table>fake</table>";</script><template><table><tr><td>not attendance</td></tr></table></template>');
  const a = parse(s), b = parse(s);
  assert.equal(a.length, 2); assert.equal(a[0].rawHash, b[0].rawHash);
  assert.equal((globalThis as Record<string, unknown>).bankAttack, undefined);
});
