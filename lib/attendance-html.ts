import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { TimeBankError } from "@/lib/time-bank";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
export type HtmlAttendanceReport = {
  format: "HTM"; department: string; rawDate: string; sourceRow: number; dateMarked: boolean;
  present: string; night: string; authorizedExtras: Record<string, string>; extras: Record<string, string>;
  currentBalance: string; mealAllowance: string; tolerance: string;
};
export type AttendanceSheet = { name: string; rows: unknown[][]; reports?: Map<number, HtmlAttendanceReport> };
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const normal = (s: string) => clean(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
const blocked = new Set(["script", "style", "template", "noscript", "iframe", "object"]);
const isElement = (node: Node): node is Element => "tagName" in node;
function children(node: Node): Node[] { return "childNodes" in node ? node.childNodes : []; }
function text(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  if (isElement(node) && blocked.has(node.tagName)) return "";
  if (isElement(node) && node.tagName === "br") return " ";
  return children(node).map(text).join("");
}
function attr(node: Element, name: string) { return node.attrs.find(a => a.name === name)?.value; }
function decodeHtml(bytes: Uint8Array) {
  let encoding: string | undefined;
  if (bytes[0] === 255 && bytes[1] === 254) encoding = "utf-16le";
  else if (bytes[0] === 254 && bytes[1] === 255) encoding = "utf-16be";
  else if (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) encoding = "utf-8";
  else encoding = new TextDecoder("windows-1252").decode(bytes.subarray(0, 4096)).match(/charset\s*=\s*["']?\s*([a-z0-9_-]+)/i)?.[1];
  try {
    if (encoding) {
      if (!/^(utf-?8|utf-16le|utf-16be|windows-1252|iso-8859-1|us-ascii)$/i.test(encoding)) throw new Error("unsupported");
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    }
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { return new TextDecoder("windows-1252").decode(bytes); }
  } catch { throw new TimeBankError("A codificação do HTM não é suportada ou o ficheiro está danificado."); }
}
function tables(root: Node) {
  const found: Element[] = [], stack: { node: Node; depth: number }[] = [{ node: root, depth: 0 }];
  let count = 0;
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    if (++count > 200000 || depth > 100) throw new TimeBankError("O HTM excede os limites de estrutura.");
    if (isElement(node)) {
      if (blocked.has(node.tagName)) continue;
      if (node.tagName === "table") { found.push(node); if (found.length > 250) throw new TimeBankError("Máximo de 250 tabelas no HTM."); }
    }
    for (const child of children(node).slice().reverse()) stack.push({ node: child, depth: depth + 1 });
  }
  return found;
}
function tableRows(table: Element) {
  return children(table).flatMap(node => {
    if (!isElement(node)) return [];
    if (node.tagName === "tr") return [node];
    return ["tbody", "thead", "tfoot"].includes(node.tagName) ? children(node).filter((child): child is Element => isElement(child) && child.tagName === "tr") : [];
  });
}
function rowCells(row: Element) { return children(row).filter((n): n is Element => isElement(n) && ["td", "th"].includes(n.tagName)); }
function grid(rows: Element[], budget: { cells: number }) {
  const expanded: string[][] = [];
  for (let r = 0; r < rows.length; r++) {
    expanded[r] ||= [];
    let c = 0;
    for (const cell of rowCells(rows[r])) {
      while (expanded[r][c] !== undefined) c++;
      const span = (name: string) => { const raw = attr(cell, name) || "1"; if (!/^\d{1,2}$/.test(raw) || Number(raw) < 1) throw new TimeBankError("Células mescladas inválidas no HTM."); return Number(raw); };
      const width = span("colspan"), height = span("rowspan");
      if (c + width > 80 || r + height > rows.length + 2) throw new TimeBankError("Tabela HTM demasiado extensa.");
      const value = clean(text(cell));
      if (value.length > 2000) throw new TimeBankError("Célula demasiado longa no HTM.");
      for (let y = r; y < r + height; y++) {
        expanded[y] ||= [];
        for (let x = c; x < c + width; x++) {
          if (++budget.cells > 300000 || expanded[y][x] !== undefined) throw new TimeBankError("Tabela HTM sobreposta ou demasiado extensa.");
          expanded[y][x] = value;
        }
      }
      c += width;
    }
  }
  return expanded;
}
const canonicalHeader = ["DATA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "ENTRADA", "SAÍDA", "EFETIVO", "FALTAS JUST.", "FALTAS INJUST.", "AUSÊNCIAS.", "EXTRAS", "OBS."];
export function readHtmlAttendance(bytes: Uint8Array): AttendanceSheet[] {
  const html = decodeHtml(bytes);
  if (html.includes("\0")) throw new TimeBankError("HTM inválido.");
  const root = parse(html, { scriptingEnabled: false });
  const result: AttendanceSheet[] = [], budget = { cells: 0 };
  for (const table of tables(root)) {
    const originalRows = tableRows(table);
    if (originalRows.length > 1000) throw new TimeBankError("Máximo de 1000 linhas por tabela HTM.");
    const title = originalRows.map(r => clean(text(rowCells(r)[0] || r))).find(t => /^([A-Za-z0-9._]+)\s*-\s*.+/.test(t) && !/^\d{2}[-/]\d{2}[-/]20\d{2}/.test(t));
    const identity = title?.match(/^([A-Za-z0-9._]+)\s*-\s*([^|]+)(?:\|\s*(.*))?$/);
    if (!identity) {
      if (originalRows.some(r => /^\*?\s*\d{1,2}[/-]\d{1,2}[/-]20\d{2}/.test(clean(text(rowCells(r)[0] || r))))) throw new TimeBankError("Tabela de picagens sem identificação do colaborador.");
      continue;
    }
    const expanded = grid(originalRows, budget), headerRow = expanded.findIndex(r => normal(r[0] || "") === "DATA");
    if (headerRow < 0 || !expanded[headerRow + 1]) throw new TimeBankError("Cabeçalho de picagens em falta no HTM.");
    const top = expanded[headerRow].map(normal), bottom = expanded[headerRow + 1].map(normal);
    if (!top.slice(1, 9).every(h => h === "MOVIMENTOS") || !bottom.slice(1, 9).every((h, i) => h === (i % 2 ? "SAIDA" : "ENTRADA"))) throw new TimeBankError("Formato de movimentos HTM não reconhecido.");
    const find = (parent: string, child?: string) => top.findIndex((h, i) => h === parent && (!child || bottom[i] === child));
    const columns = { effective: find("EFETIVO", "TOTAL"), night: find("EFETIVO", "NOITE"), justified: find("FALTAS", "JUSTIFICADAS"), unjustified: find("FALTAS", "INJUSTIFICADAS"), present: find("TEMPO PRESENTE"), balance: find("CONTA CORRENTE"), meal: find("SUB. ALIMENTACAO"), tolerance: find("TOLERANCIA"), observation: find("OBSERVACOES") };
    if (Object.values(columns).some(i => i < 0)) throw new TimeBankError("Faltam colunas do processamento iTIME no HTM.");
    const rows: unknown[][] = [[`${identity[1]} - ${clean(identity[2])}`], canonicalHeader], reports = new Map<number, HtmlAttendanceReport>();
    for (let r = headerRow + 2; r < expanded.length; r++) {
      const row = expanded[r], rawDate = clean(row[0] || "");
      const match = rawDate.match(/^(\*)?\s*(\d{2}\/\d{2}\/20\d{2})(?:\s*\([^)]{1,12}\))?$/);
      if (!match) { if (/^\*?\s*\d{1,2}[/-]/.test(rawDate)) throw new TimeBankError("Data não reconhecida no HTM."); continue; }
      if (row.length !== top.length) throw new TimeBankError("Linha de picagens HTM com colunas em falta ou a mais.");
      const extras = (parent: string) => Object.fromEntries(top.flatMap((h, i) => h === parent ? [[bottom[i], row[i] || ""]] : []));
      reports.set(rows.length, { format: "HTM", department: clean(identity[3] || ""), rawDate, sourceRow: r + 1, dateMarked: !!match[1], present: row[columns.present] || "", night: row[columns.night] || "", authorizedExtras: extras("EXTRAS AUTORIZADOS"), extras: extras("EXTRAS"), currentBalance: row[columns.balance] || "", mealAllowance: row[columns.meal] || "", tolerance: row[columns.tolerance] || "" });
      rows.push([match[2], ...row.slice(1, 9), row[columns.effective] || "", row[columns.justified] || "", row[columns.unjustified] || "", "", "", row[columns.observation] || ""]);
    }
    if (rows.length === 2) throw new TimeBankError("Tabela de colaborador sem dias de ponto no HTM.");
    result.push({ name: `HTM ${identity[1]}`, rows, reports });
    if (result.length > 100) throw new TimeBankError("Máximo de 100 colaboradores por HTM.");
  }
  if (!result.length) throw new TimeBankError("Não foram encontradas tabelas de processamento iTIME no HTM.");
  return result;
}
