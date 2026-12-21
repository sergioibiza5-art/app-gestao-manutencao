import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseCalibrationImport } from "./calibration-import";

const headers = "codigo_equipamento;equipamento;descricao;data_calibracao;proxima_validade;aprovado;notas";
const parse = (row: string) => parseCalibrationImport(Buffer.from(headers + "\n" + row), "calibracoes.csv");
test("Portuguese and ISO dates are exact, codes trimmed, quoted CSV supported", () => {
  const [row] = parse(' ANE_1 ;Anemómetro;Anual;26/01/2026;2027-01-26;SIM;"nota; com separador"');
  assert.equal(row.code, "ANE_1"); assert.equal(row.equipmentName, "Anemómetro");
  assert.equal(row.calibrationDate.toISOString(), "2026-01-26T00:00:00.000Z");
  assert.equal(row.nextDueDate?.toISOString(), "2027-01-26T00:00:00.000Z");
  assert.equal(row.notes, "nota; com separador"); assert.equal(row.approved, true);
  assert.equal(row.title, "Calibração"); assert.equal(row.periodicity, "Anual");
});
test("Windows-1252 accents, optional dates and negative approval", () => {
  const bytes = Buffer.from(headers + "\nEQ;Balan\xe7a;Anual;;31/12/2026;N\xe3o;", "latin1");
  const now = new Date("2026-12-18T00:00:00Z"), [row] = parseCalibrationImport(bytes, "teste.csv", now);
  assert.equal(row.equipmentName, "Balança"); assert.equal(row.approved, false); assert.equal(row.calibrationDate, now);
});
test("Invalid dates, headers, empty files, wrong types and oversized files are rejected", () => {
  assert.throws(() => parse("EQ;;Anual;31/02/2026;;sim;"), /Linha 2/);
  assert.throws(() => parse("EQ;;Anual;01/02/26;;sim;"), /DD\/MM\/AAAA/);
  assert.throws(() => parse("EQ;;Anual;01/02/2026;;talvez;"), /aprovado/);
  assert.throws(() => parse(";;Anual;01/02/2026;;sim;"), /código/);
  assert.throws(() => parseCalibrationImport(Buffer.from("x;y\na;b"), "t.csv"), /colunas/);
  assert.throws(() => parseCalibrationImport(Buffer.alloc(0), "t.csv"), /Seleciona/);
  assert.throws(() => parseCalibrationImport(Buffer.from("a"), "t.pdf"), /ficheiro Excel/);
  assert.throws(() => parseCalibrationImport(Buffer.alloc(2_000_001), "t.csv"), /2 MB/);
});
test("Excel serial dates and the 1904 date system", () => {
  for (const date1904 of [false, true]) {
    const book = XLSX.utils.book_new();
    book.Workbook = { WBProps: { date1904 } };
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers.split(";"), ["EQ", "Equipamento", "Anual", date1904 ? 44586 : 46048, "26/01/2027", "sim", ""]]), "Calibracoes");
    const [row] = parseCalibrationImport(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), "t.xlsx");
    assert.equal(row.calibrationDate.toISOString().slice(0, 10), "2026-01-26");
  }
});
test("A bad later row rejects the entire file", () => {
  assert.throws(() => parse("EQ;;Anual;26/01/2026;;sim;\nEQ2;;Anual;data errada;;sim;"), /Linha 3/);
});
test("N/A validity remains empty and does not grant approval", () => {
  const [row] = parse("EQ;;Bienal;20/06/2024;N/A;N/A;");
  assert.equal(row.nextDueDate, null); assert.equal(row.approved, false);
  assert.equal(row.nextDueDateManual, true);
});
test("Blank validity is calculated, while an explicit date overrides periodicity", () => {
  const [auto] = parse("EQ;;Anual;10/01/2026;;SIM;");
  assert.equal(auto.nextDueDate?.toISOString().slice(0, 10), "2027-01-10"); assert.equal(auto.nextDueDateManual, false);
  const [manual] = parse("EQ;;Anual;10/01/2026;15/12/2026;SIM;");
  assert.equal(manual.nextDueDate?.toISOString().slice(0, 10), "2026-12-15"); assert.equal(manual.nextDueDateManual, true);
});
test("Month-only dates use the first day as requested", () => {
  for (const date of ["mar/26", "março/2026", "03/2026"]) {
    const [row] = parse(`EQ;;Anual;${date};02/03/2027;SIM;`);
    assert.equal(row.calibrationDate.toISOString().slice(0, 10), "2026-03-01");
  }
});
test("Explicit periodicity stays separate from equipment and calibration description", () => {
  const [row] = parseCalibrationImport(Buffer.from("codigo_equipamento;equipamento;descricao;periodicidade;data_calibracao\nBAL_9;Balança AC1;Verificação de precisão;Trienal;18/12/2026"), "t.csv");
  assert.equal(row.equipmentName, "Balança AC1"); assert.equal(row.title, "Verificação de precisão"); assert.equal(row.periodicity, "Trienal");
});
