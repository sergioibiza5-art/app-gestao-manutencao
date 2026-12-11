import * as XLSX from "xlsx";
import { unzipSync } from "fflate";
import { createHash } from "node:crypto";
import { attendanceCode } from "@/lib/departments";
import { TimeBankError, validBankDate, type ClockInterval, type DayKind } from "@/lib/time-bank";
import { readHtmlAttendance, type AttendanceSheet, type HtmlAttendanceReport } from "@/lib/attendance-html";

export type ImportedDay = { code: string; name: string; day: string; intervals: ClockInterval[]; kind: DayKind; justifiedMinutes: number | null; notes: string; rawHash: string; raw: { punches: string[]; observation: string; justified: string; unjustified: string; absences: string; effective: string; sourceExtras: string; sheet: string; row: number; annotation: boolean; report?: HtmlAttendanceReport }; sourceName: string };
const clean = (v: unknown) => String(v ?? "").replace(/\u00a0/g, " ").trim();
const normalize = (v: unknown) => clean(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
function dateValue(value: unknown, date1904 = false) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") { const d = XLSX.SSF.parse_date_code(value, { date1904 }); return d ? `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}` : ""; }
  if (/^20\d{2}-\d{2}-\d{2}$/.test(clean(value))) return clean(value);
  const m = clean(value).match(/^(\d{2})[-/](\d{2})[-/](20\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}
function clockValue(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(11, value.getUTCSeconds() ? 19 : 16);
  if (typeof value === "number" && value >= 0 && value < 1) {
    const n = Math.round(value * 1440);
    if (Math.abs(value * 1440 - n) > 0.000001) return XLSX.SSF.format("hh:mm:ss", value);
    return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  }
  return clean(value);
}
export function parseAttendance(buffer: Uint8Array, sourceName: string): ImportedDay[] {
  const html = /\.html?$/i.test(sourceName);
  if ((!html && !sourceName.toLowerCase().endsWith(".xlsx")) || buffer.length > 2_000_000) throw new TimeBankError("Usa ficheiros XLSX, HTM ou HTML até 2 MB cada.");
  let sheets: AttendanceSheet[], date1904 = false;
  if (html) sheets = readHtmlAttendance(buffer);
  else {
    let size = 0, entries = 0, workbookFound = false;
    try {
      unzipSync(buffer, { filter: file => {
        size += file.originalSize; entries++;
        if (size > 20_000_000 || entries > 1000) throw new TimeBankError("O ficheiro excede o limite de conteúdo Excel.");
        if (file.name === "xl/workbook.xml") workbookFound = true;
        return false;
      } });
    } catch (error) { if (error instanceof TimeBankError) throw error; throw new TimeBankError("Ficheiro XLSX inválido."); }
    if (!workbookFound) throw new TimeBankError("Não foi encontrado um livro Excel válido.");
    const book = XLSX.read(buffer, { type: "array", cellDates: false, sheetRows: 4002 });
    date1904 = !!book.Workbook?.WBProps?.date1904;
    if (book.SheetNames.length > 30) throw new TimeBankError("Máximo de 30 folhas por ficheiro.");
    sheets = book.SheetNames.map(sheet => {
      const fullRange = book.Sheets[sheet]["!fullref"] || book.Sheets[sheet]["!ref"];
      if (fullRange && XLSX.utils.decode_range(fullRange).e.r > 4001) throw new TimeBankError("A folha excede 4000 linhas de dados.");
      return { name: sheet, rows: XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], { header: 1, raw: true, defval: null }) };
    });
  }
  const result: ImportedDay[] = [], keys = new Set<string>();
  for (const input of sheets) {
    const { name: sheet, rows } = input;
    let identity: { code: string; name: string } | null = null, header: string[] | null = null;
    let movementsFormat = false;
    for (let r = 0; r < rows.length; r++) {
      let row = rows[r];
      if (normalize(row[0]) === "NUMERO" && normalize(row[1]) === "NOME") {
        const fields = row.map(normalize);
        const expected = ["NUMERO", "NOME", "DATA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "TEMPO PRESENTE", "OBS."];
        if (fields.length !== expected.length || fields.some((field, i) => field !== expected[i])) throw new TimeBankError(`Formato de movimentos iTIME não reconhecido em ${sheet}.`);
        movementsFormat = true;
        identity = null;
        header = ["DATA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "ENTRADA", "SAIDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSENCIAS.", "EXTRAS", "OBS."];
        continue;
      }
      if (movementsFormat) {
        if (row.every(v => !clean(v))) continue;
        const code = clean(row[0]), name = clean(row[1]);
        if (row.length !== 13 || !/^[A-Za-z0-9._-]{1,40}$/.test(code) || !name || name.length > 180) throw new TimeBankError(`Colaborador ou colunas inválidos em ${sheet}, linha ${r + 1}.`);
        identity = { code: attendanceCode(code)!, name };
        row = [row[2], ...row.slice(3, 11), row[11], "", "", "", "", row[12]];
      }
      const title = clean(row[0]).match(/^([A-Za-z0-9._]+)\s*-\s*(.+)$/);
      if (!movementsFormat && title && !dateValue(row[0], date1904)) {
        if (title[2].length > 180) throw new TimeBankError("Nome de colaborador demasiado longo no ficheiro.");
        identity = { code: attendanceCode(title[1])!, name: title[2] }; header = null; continue;
      }
      if (normalize(row[0]) === "DATA") {
        header = row.map(normalize);
        if (header.filter(x => x === "ENTRADA").length !== 4 || header.filter(x => x === "SAIDA").length !== 4 || !header.slice(1, 9).every((h, i) => h === (i % 2 ? "SAIDA" : "ENTRADA"))) throw new TimeBankError(`Formato de picagens não reconhecido em ${sheet}.`);
        if (!["EFETIVO", "EXTRAS", "FALTAS JUST.", "FALTAS INJUST."].every(h => header!.includes(h)) || !header.some(h => h.startsWith("AUSENCIAS")) || !header.some(h => h.startsWith("OBS"))) throw new TimeBankError(`Faltam colunas de ausências/observações do iTIME em ${sheet}.`);
        continue;
      }
      const day = dateValue(row[0], date1904);
      if (!day) { if (movementsFormat) throw new TimeBankError(`Data inválida em ${sheet}, linha ${r + 1}.`); continue; }
      if (!identity || !header || !validBankDate(day)) throw new TimeBankError(`Data ou colaborador inválido em ${sheet}, linha ${r + 1}.`);
      const key = identity.code + ":" + day;
      if (keys.has(key)) throw new TimeBankError(`Data repetida para o código ${identity.code}: ${day}.`);
      keys.add(key);
      const punches = header.flatMap((name, i) => ["ENTRADA", "SAIDA"].includes(name) ? [clockValue(row[i])] : []);
      let annotation = false;
      const clocks = punches.map(p => { const m = p.match(/^(\d{1,2}:\d{2})([./\s]*)$/); if (!m) return p; if (m[2]) annotation = true; return m[1].padStart(5, "0"); });
      const intervals = Array.from({ length: 4 }, (_, i) => ({ start: clocks[i * 2], end: clocks[i * 2 + 1], returned: false })).filter(i => i.start || i.end);
      const observation = clean(row[header.findIndex(x => x.startsWith("OBS"))]);
      const source = {
        justified: clean(row[header.indexOf("FALTAS JUST.")]), unjustified: clean(row[header.indexOf("FALTAS INJUST.")]),
        absences: clean(row[header.findIndex(x => x.startsWith("AUSENCIAS"))]), effective: clean(row[header.indexOf("EFETIVO")]), sourceExtras: clean(row[header.indexOf("EXTRAS")]),
      };
      if (observation.length > 2000 || punches.some(p => p.length > 80) || Object.values(source).some(v => v.length > 80)) throw new TimeBankError(`Campos demasiado longos em ${sheet}, linha ${r + 1}.`);
      const note = normalize(observation);
      const justified = /^\d{1,3}:[0-5]\d$/.test(source.justified) && source.justified !== "00:00";
      const justifiedMinutes = justified ? Number(source.justified.split(":")[0]) * 60 + Number(source.justified.split(":")[1]) : null;
      const kind: DayKind = note.includes("FERIADO") ? "HOLIDAY" : justified || /FERIAS|BAIXA|JUSTIFICAD/.test(note) && !/INJUSTIFICAD/.test(note) ? "EXEMPT" : /\b(FOLGA|DESCANSO)\b/.test(note) || [0, 6].includes(new Date(day + "T12:00:00Z").getUTCDay()) ? "REST" : "NORMAL";
      const report = input.reports?.get(r);
      const raw = { punches, observation, ...source, sheet, row: report?.sourceRow ?? r + 1, annotation: annotation || !!report?.dateMarked, ...(report ? { report } : {}) };
      const reportContent = report ? { ...report, sourceRow: undefined } : undefined;
      const rawHash = createHash("sha256").update(JSON.stringify({ code: identity.code, day, punches, observation, ...source, ...(reportContent ? { report: reportContent } : {}) })).digest("hex");
      result.push({ ...identity, day, intervals, kind, justifiedMinutes, notes: observation, rawHash, raw, sourceName });
      if (result.length > 4000) throw new TimeBankError("Máximo de 4000 dias por importação.");
    }
  }
  if (!result.length) throw new TimeBankError("Não foram encontrados registos iTIME no ficheiro.");
  return result;
}
