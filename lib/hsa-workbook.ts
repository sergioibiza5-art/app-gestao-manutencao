import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import {
  DOMParser,
  XMLSerializer,
  type Document as XmlDocument,
  type Element as XmlElement,
} from "@xmldom/xmldom";
import * as XLSX from "xlsx";

import { datasets, type HsaMapping } from "@/lib/hsa-fields";
export { reportKinds, datasets, type HsaMapping } from "@/lib/hsa-fields";
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
function parse(xml: Uint8Array) {
  const text = strFromU8(xml);
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("XML não permitido no modelo.");
  return new DOMParser().parseFromString(text, "application/xml");
}
function packXml(doc: XmlDocument) {
  return strToU8(new XMLSerializer().serializeToString(doc));
}
export function openHsaWorkbook(bytes: Uint8Array) {
  if (bytes.length > 4_000_000) throw new Error("O modelo deve ter até 4 MB.");
  let total = 0,
    count = 0;
  const zip = unzipSync(bytes, {
    filter: (e) => {
      total += e.originalSize;
      count++;
      if (total > 64_000_000 || e.originalSize > 20_000_000 || count > 3000)
        throw new Error("Modelo demasiado grande.");
      return true;
    },
  });
  if (
    !zip["xl/workbook.xml"] ||
    Object.keys(zip).some((k) => /vbaProject|externalLinks|embeddings/i.test(k))
  )
    throw new Error(
      "Usa um XLSX sem macros, ligações externas ou objetos incorporados.",
    );
  return zip;
}
export function inspectHsaTemplate(
  bytes: Uint8Array,
  kind: string,
): HsaMapping[] {
  openHsaWorkbook(bytes);
  const w = XLSX.read(bytes, { type: "array", bookVBA: false });
  const out: HsaMapping[] = [];
  const add = (
    dataset: string,
    field: string,
    sheet: string,
    cell: string,
    rows = 500,
  ) => {
    if (w.Sheets[sheet]) out.push({ dataset, field, sheet, cell, rows });
  };
  if (kind === "SEVESO") {
    for (const [field, col] of Object.entries({
      name: "B",
      physicalState: "C",
      storage: "D",
      maximumTonnes: "E",
      designated: "F",
      categories: "G",
      H: "H",
      P: "I",
      E: "J",
      O: "K",
    }))
      add("CHEMICALS", field, "III. Inventário", col + "22", 207);
  } else if (kind === "MATRIX") {
    const sheet = w.SheetNames.find((n) => n.toLowerCase() === "quimicos");
    if (sheet) {
      const recent = String(w.Sheets[sheet]["B7"]?.v || "")
        .toLowerCase()
        .includes("refer");
      const map = recent
        ? {
            name: "A",
            reference: "B",
            fdsDate: "C",
            categories: "J",
            applicable: "K",
            hazards: "L",
            quantity: "M",
            unit: "N",
            packageQuantity: "O",
            measure: "P",
            total: "Q",
            ler: "R",
          }
        : {
            name: "A",
            reference: "C",
            fdsDate: "E",
            quantity: "K",
            total: "L",
            ler: "M",
          };
      for (const [field, col] of Object.entries(map))
        add("CHEMICALS", field, sheet, col + (recent ? 8 : 7));
    }
    for (const [dataset, sheet, row, qty, cost, invoice] of [
      ["WATER", "Água", 5, "B", "E", "D"],
      ["ELECTRICITY", "Energia", 5, "C", "F", "D"],
      ["GASOLINE", "Combustiveis", 5, "B", "E", "D"],
      ["DIESEL", "Combustiveis", 22, "B", "E", "D"],
    ] as const) {
      add(dataset, "month", sheet, "A" + row, 12);
      add(dataset, "quantity", sheet, qty + row, 12);
      add(dataset, "cost", sheet, cost + row, 12);
      add(dataset, "invoice", sheet, invoice + row, 12);
    }
  }
  return out;
}
export function validateMappings(raw: unknown, sheets: string[]): HsaMapping[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100)
    throw new Error("Configura entre 1 e 100 campos no modelo.");
  const used = new Set<string>();
  return raw.map((m) => {
    if (
      !m ||
      !datasets[m.dataset]?.[m.field] ||
      !sheets.includes(m.sheet) ||
      !/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(m.cell) ||
      !Number.isInteger(m.rows) ||
      m.rows < 1 ||
      m.rows > 1000
    )
      throw new Error("Mapeamento inválido.");
    const { c, r } = XLSX.utils.decode_cell(m.cell);
    if (c > 16383 || r + m.rows > 1048576)
      throw new Error("Intervalo fora da folha.");
    for (let i = 0; i < m.rows; i++) {
      const key = m.sheet + "!" + c + ":" + (r + i);
      if (used.has(key))
        throw new Error("Dois campos sobrepõem o mesmo intervalo.");
      used.add(key);
    }
    return {
      dataset: m.dataset,
      field: m.field,
      sheet: m.sheet,
      cell: m.cell,
      rows: m.rows,
    };
  });
}
export function hsaSheetNames(bytes: Uint8Array) {
  openHsaWorkbook(bytes);
  return XLSX.read(bytes, { type: "array", bookSheets: true }).SheetNames;
}
export type HsaRows = Record<string, Record<string, string | number | null>[]>;
export function generateHsaWorkbook(
  bytes: Uint8Array,
  mappings: HsaMapping[],
  data: HsaRows,
  notes: string[],
  title: string,
) {
  const zip = openHsaWorkbook(bytes),
    wb = parse(zip["xl/workbook.xml"]),
    rel = parse(zip["xl/_rels/workbook.xml.rels"]);
  const sheets = Array.from(wb.getElementsByTagNameNS(ns, "sheet"));
  const documents = new Map<string, XmlDocument>();
  const styles = zip["xl/styles.xml"] ? parse(zip["xl/styles.xml"]) : null;
  const styleCache = new Map<string, string>();
  const styled = (base: string, color?: string) => {
    if (!styles) return base;
    const key = base + (color || "wrap");
    if (styleCache.has(key)) return styleCache.get(key)!;
    const xfs = styles.getElementsByTagNameNS(ns, "cellXfs")[0];
    const originals = Array.from(xfs.childNodes).filter(
      (n) => n.nodeType === 1,
    );
    const xf = originals[Number(base) || 0].cloneNode(true) as XmlElement;
    if (color) {
      const fills = styles.getElementsByTagNameNS(ns, "fills")[0];
      const fillId = Array.from(fills.childNodes).filter(
        (n) => n.nodeType === 1,
      ).length;
      const fill = styles.createElementNS(ns, "fill"),
        pattern = styles.createElementNS(ns, "patternFill"),
        fg = styles.createElementNS(ns, "fgColor");
      pattern.setAttribute("patternType", "solid");
      fg.setAttribute("rgb", color);
      pattern.appendChild(fg);
      fill.appendChild(pattern);
      fills.appendChild(fill);
      fills.setAttribute("count", String(fillId + 1));
      xf.setAttribute("fillId", String(fillId));
      xf.setAttribute("applyFill", "1");
    } else {
      let align = xf.getElementsByTagNameNS(ns, "alignment")[0];
      if (!align) {
        align = styles.createElementNS(ns, "alignment");
        xf.appendChild(align);
      }
      align.setAttribute("wrapText", "1");
      align.setAttribute("vertical", "top");
      xf.setAttribute("applyAlignment", "1");
    }
    const index = String(originals.length);
    xfs.appendChild(xf);
    xfs.setAttribute("count", String(originals.length + 1));
    styleCache.set(key, index);
    return index;
  };
  const sheetPath = (name: string) => {
    const s = sheets.find((s) => s.getAttribute("name") === name)!;
    const id = s.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "id",
    );
    const r = Array.from(rel.getElementsByTagName("Relationship")).find(
      (r) => r.getAttribute("Id") === id,
    )!;
    const target = r.getAttribute("Target")!;
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path) || !zip[path])
      throw new Error("Folha do modelo inválida.");
    return path;
  };
  for (const m of mappings) {
    const rows = data[m.dataset] || [];
    if (rows.length > m.rows)
      throw new Error(
        `O intervalo de ${m.sheet}!${m.cell} só permite ${m.rows} linhas; existem ${rows.length}.`,
      );
    const path = sheetPath(m.sheet);
    let doc = documents.get(path);
    if (!doc) {
      doc = parse(zip[path]);
      documents.set(path, doc);
    }
    const body = doc.getElementsByTagNameNS(ns, "sheetData")[0],
      start = XLSX.utils.decode_cell(m.cell);
    for (let i = 0; i < m.rows; i++) {
      const address = XLSX.utils.encode_cell({ c: start.c, r: start.r + i });
      let row = Array.from(body.childNodes).find(
        (n) =>
          n.nodeType === 1 &&
          (n as XmlElement).getAttribute("r") === String(start.r + i + 1),
      ) as XmlElement | undefined;
      if (!row) {
        row = doc.createElementNS(ns, "row");
        row.setAttribute("r", String(start.r + i + 1));
        const later = Array.from(body.childNodes).find(
          (n) =>
            n.nodeType === 1 &&
            Number((n as XmlElement).getAttribute("r")) > start.r + i + 1,
        );
        body.insertBefore(row, later || null);
      }
      let cell = Array.from(row.childNodes).find(
        (n) =>
          n.nodeType === 1 && (n as XmlElement).getAttribute("r") === address,
      ) as XmlElement | undefined;
      if (!cell) {
        cell = doc.createElementNS(ns, "c");
        cell.setAttribute("r", address);
        const later = Array.from(row.childNodes).find(
          (n) =>
            n.nodeType === 1 &&
            XLSX.utils.decode_cell((n as XmlElement).getAttribute("r")!).c >
              start.c,
        );
        row.insertBefore(cell, later || null);
      }
      while (cell.firstChild) cell.removeChild(cell.firstChild);
      cell.removeAttribute("t");
      const value = rows[i]?.[m.field];
      if (/^ghs0[1-9]$/.test(m.field))
        cell.setAttribute(
          "s",
          styled(
            cell.getAttribute("s") || "0",
            value === "X" ? "FFFFE699" : "FFFFFFFF",
          ),
        );
      if (value != null && value !== "") {
        if (typeof value === "number") {
          const v = doc.createElementNS(ns, "v");
          v.textContent = String(value);
          cell.appendChild(v);
        } else {
          cell.setAttribute("t", "inlineStr");
          const is = doc.createElementNS(ns, "is"),
            t = doc.createElementNS(ns, "t");
          t.textContent = String(value);
          is.appendChild(t);
          cell.appendChild(is);
        }
      }
    }
  }
  for (const [path, doc] of documents) {
    const refs = Array.from(doc.getElementsByTagNameNS(ns, "c"))
      .map((c) => c.getAttribute("r")!)
      .filter(Boolean);
    if (refs.length) {
      const bounds = refs.map(XLSX.utils.decode_cell);
      let dim = doc.getElementsByTagNameNS(ns, "dimension")[0];
      if (!dim) {
        dim = doc.createElementNS(ns, "dimension");
        doc.documentElement!.insertBefore(dim, doc.documentElement!.firstChild);
      }
      dim.setAttribute(
        "ref",
        XLSX.utils.encode_range({
          s: {
            r: Math.min(...bounds.map((b) => b.r)),
            c: Math.min(...bounds.map((b) => b.c)),
          },
          e: {
            r: Math.max(...bounds.map((b) => b.r)),
            c: Math.max(...bounds.map((b) => b.c)),
          },
        }),
      );
    }
    zip[path] = packXml(doc);
  }
  const auditName = "Validação HSA",
    auditPath = "xl/worksheets/hsaValidation.xml";
  if (sheets.some((s) => s.getAttribute("name") === auditName))
    throw new Error(
      "O modelo já contém uma folha Validação HSA; utiliza o modelo base, não um relatório gerado.",
    );
  const audit = parse(
    strToU8(
      `<worksheet xmlns="${ns}"><cols><col min="1" max="1" width="110" customWidth="1"/></cols><sheetData/></worksheet>`,
    ),
  );
  const sd = audit.getElementsByTagNameNS(ns, "sheetData")[0];
  [
    title,
    notes.length
      ? "RASCUNHO - DADOS POR VALIDAR"
      : "PRONTO PARA REVISÃO HSA (não submetido)",
    ...notes,
    "Só os campos mapeados foram atualizados. Os restantes valores e fórmulas pertencem ao modelo base; confirmar período e cobertura antes de usar.",
  ].forEach((value, i) => {
    const r = audit.createElementNS(ns, "row");
    r.setAttribute("r", String(i + 1));
    r.setAttribute(
      "ht",
      String(Math.max(30, Math.ceil(value.length / 95) * 16)),
    );
    r.setAttribute("customHeight", "1");
    const c = audit.createElementNS(ns, "c");
    c.setAttribute("r", "A" + (i + 1));
    c.setAttribute("s", styled("0"));
    c.setAttribute("t", "inlineStr");
    const is = audit.createElementNS(ns, "is"),
      t = audit.createElementNS(ns, "t");
    t.textContent = value;
    is.appendChild(t);
    c.appendChild(is);
    r.appendChild(c);
    sd.appendChild(r);
  });
  zip[auditPath] = packXml(audit);
  const rid = "rIdHsa" + Date.now();
  const s = wb.createElementNS(ns, "sheet");
  s.setAttribute("name", auditName);
  s.setAttribute(
    "sheetId",
    String(
      Math.max(...sheets.map((s) => Number(s.getAttribute("sheetId")))) + 1,
    ),
  );
  s.setAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "r:id",
    rid,
  );
  const ss = wb.getElementsByTagNameNS(ns, "sheets")[0];
  ss.appendChild(s);
  const view = wb.getElementsByTagNameNS(ns, "workbookView")[0];
  if (view) view.setAttribute("activeTab", String(sheets.length));
  const r = rel.createElement("Relationship");
  r.setAttribute("Id", rid);
  r.setAttribute(
    "Type",
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet",
  );
  r.setAttribute("Target", "worksheets/hsaValidation.xml");
  rel.documentElement!.appendChild(r);
  const types = parse(zip["[Content_Types].xml"]),
    override = types.createElement("Override");
  override.setAttribute("PartName", "/" + auditPath);
  override.setAttribute(
    "ContentType",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
  );
  types.documentElement!.appendChild(override);
  let calc = wb.getElementsByTagNameNS(ns, "calcPr")[0];
  if (!calc) {
    calc = wb.createElementNS(ns, "calcPr");
    wb.documentElement!.appendChild(calc);
  }
  calc.setAttribute("fullCalcOnLoad", "1");
  calc.setAttribute("forceFullCalc", "1");
  zip["xl/workbook.xml"] = packXml(wb);
  zip["xl/_rels/workbook.xml.rels"] = packXml(rel);
  zip["[Content_Types].xml"] = packXml(types);
  if (styles) zip["xl/styles.xml"] = packXml(styles);
  return zipSync(zip, { level: 6 });
}
