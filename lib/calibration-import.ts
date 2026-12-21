import * as XLSX from "xlsx";
import { unzipSync } from "fflate";
import { calibrationDescription } from "@/lib/calibration-description";
import { calibrationValidity } from "@/lib/calibration-validity";

export class CalibrationImportError extends Error {}
export type CalibrationImportRow = {
  line: number; code: string; equipmentName: string; title: string; periodicity: string | null; certificateNo: string | null;
  calibrationDate: Date; nextDueDate: Date | null; nextDueDateManual: boolean; result: string | null; approved: boolean;
  notes: string | null; fileUrl: string | null; fileName: string | null;
};
const clean = (value: unknown) => String(value ?? "").trim();
const header = (value: unknown) => clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "_");

function parseDate(value: unknown, line: number, field: string, date1904: boolean): Date | null {
  if (!clean(value) || /^n\/?a$/i.test(clean(value))) return null;
  let year: number, month: number, day: number;
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value, { date1904 });
    if (!parsed) throw new CalibrationImportError(`Linha ${line}: ${field} inválida.`);
    year = parsed.y; month = parsed.m; day = parsed.d;
  } else {
    let text = clean(value);
    const monthOnly = /^(jan(?:eiro)?|fev(?:ereiro)?|mar(?:co|ço)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?|\d{1,2})[/-](\d{2}|\d{4})$/i.exec(text);
    if (monthOnly) {
      const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
      const month = /^\d+$/.test(monthOnly[1]) ? Number(monthOnly[1]) : months.indexOf(monthOnly[1].slice(0, 3).toLowerCase()) + 1;
      const year = monthOnly[2].length === 2 ? 2000 + Number(monthOnly[2]) : Number(monthOnly[2]);
      text = `${year}-${String(month).padStart(2, "0")}-01`;
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text), pt = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    if (!iso && !pt) throw new CalibrationImportError(`Linha ${line}: ${field} "${text}" inválida. Usa DD/MM/AAAA ou AAAA-MM-DD.`);
    year = Number(iso ? iso[1] : pt![3]); month = Number(iso ? iso[2] : pt![2]); day = Number(iso ? iso[3] : pt![1]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new CalibrationImportError(`Linha ${line}: ${field} inválida.`);
  return date;
}

export function parseCalibrationImport(buffer: Uint8Array, name: string, now = new Date()): CalibrationImportRow[] {
  if (!buffer.length) throw new CalibrationImportError("Seleciona um ficheiro Excel (.xlsx) ou CSV.");
  if (buffer.length > 2_000_000) throw new CalibrationImportError("O ficheiro não pode exceder 2 MB.");
  const excel = /\.xlsx$/i.test(name);
  if (!excel && !/\.csv$/i.test(name)) throw new CalibrationImportError("Usa um ficheiro Excel (.xlsx) ou CSV.");
  let book: XLSX.WorkBook;
  try {
    if (excel) {
      let size = 0, entries = 0, found = false;
      unzipSync(buffer, { filter: file => {
        size += file.originalSize; entries++;
        if (size > 20_000_000 || entries > 1000) throw new CalibrationImportError("O conteúdo Excel excede o limite permitido.");
        if (file.name === "xl/workbook.xml") found = true;
        return false;
      } });
      if (!found) throw new CalibrationImportError("Ficheiro Excel inválido.");
      book = XLSX.read(buffer, { type: "array", cellDates: false, sheetRows: 502 });
    } else {
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
      catch { text = new TextDecoder("windows-1252").decode(buffer); }
      book = XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string", raw: true, sheetRows: 502 });
    }
  } catch (error) {
    if (error instanceof CalibrationImportError) throw error;
    throw new CalibrationImportError("Não foi possível ler o ficheiro. Guarda-o como Excel (.xlsx) ou CSV e tenta novamente.");
  }
  if (book.SheetNames.length !== 1) throw new CalibrationImportError("Usa um ficheiro com uma única folha de calibrações.");
  const sheet = book.Sheets[book.SheetNames[0]], range = sheet["!fullref"] || sheet["!ref"];
  if (range && XLSX.utils.decode_range(range).e.r > 500) throw new CalibrationImportError("Importa no máximo 500 calibrações de cada vez.");
  const values = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  const headers = (values[0] || []).map(header);
  if ((!headers.includes("codigo_equipamento") && !headers.includes("equipamento")) || !headers.includes("data_calibracao")) throw new CalibrationImportError("As colunas não correspondem ao modelo de calibrações. Descarrega o modelo disponível nesta página.");
  const nonempty = headers.filter(Boolean);
  if (new Set(nonempty).size !== nonempty.length) throw new CalibrationImportError("O ficheiro contém colunas repetidas.");
  const rows: CalibrationImportRow[] = [];
  const errors: string[] = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i].every(value => !clean(value))) continue;
    try {
    const row = Object.fromEntries(headers.map((key, j) => [key, values[i][j]])), line = i + 1;
    const code = clean(row.codigo_equipamento), equipmentName = clean(row.equipamento);
    if (!code && !equipmentName) throw new CalibrationImportError(`Linha ${line}: falta o código ou o nome do equipamento.`);
    const approved = header(row.aprovado);
    if (approved && !["sim", "nao", "true", "false", "1", "0", "n/a", "na"].includes(approved)) throw new CalibrationImportError(`Linha ${line}: aprovado deve ser sim, não ou N/A.`);
    const description = calibrationDescription(clean(row.descricao || row.titulo), clean(row.periodicidade));
    const calibrationDate = parseDate(row.data_calibracao, line, "data de calibração", !!book.Workbook?.WBProps?.date1904) || now;
    const supplied = parseDate(row.proxima_validade, line, "próxima validade", !!book.Workbook?.WBProps?.date1904);
    rows.push({ line, code, equipmentName, ...description, certificateNo: clean(row.numero_certificado) || null,
      calibrationDate, ...calibrationValidity(calibrationDate, description.periodicity, supplied, !!clean(row.proxima_validade)),
      result: clean(row.resultado) || null, approved: !["nao", "false", "0", "n/a", "na"].includes(approved), notes: clean(row.notas) || null,
      fileUrl: clean(row.link_certificado) || null, fileName: clean(row.nome_ficheiro) || null });
    } catch (error) {
      if (!(error instanceof CalibrationImportError)) throw error;
      errors.push(error.message);
    }
  }
  if (errors.length) throw new CalibrationImportError(errors.slice(0, 10).join("\n") + (errors.length > 10 ? `\nExistem mais ${errors.length - 10} linhas com erros.` : ""));
  if (!rows.length) throw new CalibrationImportError("O ficheiro não contém calibrações para importar.");
  return rows;
}
