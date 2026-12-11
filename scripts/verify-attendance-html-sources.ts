import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import assert from "node:assert/strict";
import { parseAttendance } from "@/lib/attendance-import";
type Node = DefaultTreeAdapterTypes.Node;
const root = process.env.ATTENDANCE_SOURCE_DIR || "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime";
function nodes(node: Node, tag: string): DefaultTreeAdapterTypes.Element[] {
  return [...("tagName" in node && node.tagName === tag ? [node] : []), ...("childNodes" in node ? node.childNodes.flatMap(n => nodes(n, tag)) : [])];
}
function text(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  return "childNodes" in node ? node.childNodes.map(text).join(" ") : "";
}
let files = 0;
for (const directory of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && d.name.startsWith("Ponto_"))) {
  for (const name of readdirSync(join(root, directory.name)).filter(n => /\.html?$/i.test(n))) {
    const bytes = readFileSync(join(root, directory.name, name)), actual = parseAttendance(bytes, name);
    const document = parse(new TextDecoder("windows-1252").decode(bytes));
    const dailyRows = nodes(document, "tr").map(row => nodes(row, "td")).filter(cells => cells[0] && /^\*?\s*\d{2}\/\d{2}\/20\d{2}/.test(text(cells[0]).trim()));
    assert.equal(actual.length, dailyRows.length, `${name}: every daily source row is represented, with no summary totals added`);
    const canonical = dailyRows.map(cells => cells.slice(1, 9).map(cell => text(cell).replace(/\s+/g, " ").trim()));
    assert.deepEqual(actual.map(d => d.raw.punches), canonical, `${name}: every raw punch is preserved`);
    assert.equal(new Set(actual.map(d => d.code + ":" + d.day)).size, actual.length);
    assert(actual.every(d => !d.name.includes("|")), "Department is not mistaken for part of the name");
    console.log(`PASS ${directory.name}: ${new Set(actual.map(d => d.code)).size} colaboradores, ${actual.length} dias; leitura apenas.`);
    files++;
  }
}
assert(files > 0, "At least one actual HTM source must be inspected");
console.log(`PASS: ${files} ficheiros reais lidos e reconciliados. Sem gravação de picagens ou saldos.`);
