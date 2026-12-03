import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { strToU8, strFromU8, zipSync } from "fflate";
import { DOMParser } from "@xmldom/xmldom";
import {
  addCalendarMonths,
  fgasAssessment,
  parseHsaNumber,
  validateFollowup,
} from "@/lib/hsa-fgas";
import {
  parseLisbonDateTimeInput as at,
  formatLisbonDateTimeInput as local,
} from "@/lib/lisbon-time";
import {
  generateHsaWorkbook,
  openHsaWorkbook,
  validateMappings,
} from "@/lib/hsa-workbook";

const circuit = {
  annex: "I",
  chargeKg: 5,
  gwp: 1000,
  category: "AC",
  hermetic: false,
  hermeticLabel: false,
  residential: false,
  detector: false,
};
for (const [kg, required, months] of [
  [4.999, false, null],
  [5, true, 12],
  [50, true, 6],
  [500, true, 3],
] as const) {
  const result = fgasAssessment({ ...circuit, chargeKg: kg });
  assert.equal(result.required, required);
  assert.equal(result.months, months);
}
assert.equal(
  fgasAssessment({ ...circuit, chargeKg: 500, detector: true }).months,
  6,
);
assert.equal(
  fgasAssessment({ ...circuit, chargeKg: 500 }).detectorRequired,
  true,
);
assert.equal(
  fgasAssessment({ ...circuit, hermetic: true, hermeticLabel: true }).required,
  false,
);
assert.equal(fgasAssessment({ ...circuit, hermetic: true }).required, true);
assert.equal(
  fgasAssessment({ ...circuit, annex: "II1", chargeKg: 1, gwp: null }).months,
  12,
);
assert.equal(
  fgasAssessment({ ...circuit, annex: "II1", chargeKg: 10, gwp: null }).months,
  6,
);
assert.equal(
  fgasAssessment({ ...circuit, annex: "II1", chargeKg: 100, gwp: null }).months,
  3,
);
assert.equal(fgasAssessment({ ...circuit, annex: "UNKNOWN" }).required, null);
assert.equal(
  fgasAssessment({ ...circuit, category: "SWITCHGEAR" }).required,
  null,
);
assert.equal(
  local(addCalendarMonths(at("2026-01-31T12:00")!, 1)),
  "2026-02-28T12:00",
);
assert.equal(
  local(addCalendarMonths(at("2026-03-15T12:00")!, 1)),
  "2026-04-15T12:00",
);
assert.equal(
  local(addCalendarMonths(at("2026-10-15T12:00")!, 1)),
  "2026-11-15T12:00",
);
assert.throws(() =>
  validateFollowup(at("2026-01-01T12:00")!, at("2026-01-02T12:00")!, 23.99),
);
assert.throws(() =>
  validateFollowup(at("2026-01-01T12:00")!, at("2026-01-01T13:00")!, 24),
);
assert.equal(
  validateFollowup(at("2026-01-01T12:00")!, at("2026-02-02T12:00")!, 24),
  "Verificada fora de prazo",
);
assert.equal(parseHsaNumber("1,234"), 1.234);
assert.equal(parseHsaNumber("", true), null);
for (const n of ["-1", "1e9", "NaN", "1.1234567"])
  assert.throws(() => parseHsaNumber(n));

const workbook = XLSX.utils.book_new();
const sheet = XLSX.utils.aoa_to_sheet([
  ["Name", "Quantity", "GHS02", "Protected"],
  ["Old", 999, "X", 7],
  ["Old2", 888, "X", 8],
]);
sheet.D2 = { t: "n", f: "B2*2", v: 1998 };
sheet["!cols"] = [{ wch: 30 }, { wch: 16 }];
XLSX.utils.book_append_sheet(workbook, sheet, "Data");
workbook.Workbook = {
  Names: [{ Name: "LocalName", Ref: "Data!$D$2", Sheet: 0 }],
};
const original = new Uint8Array(
  XLSX.write(workbook, { type: "array", bookType: "xlsx" }),
);
const parts = openHsaWorkbook(original);
parts["xl/media/protected.bin"] = strToU8("keep asset unchanged");
const base = zipSync(parts);
const mappings = validateMappings(
  [
    { dataset: "CHEMICALS", field: "name", sheet: "Data", cell: "A2", rows: 4 },
    {
      dataset: "CHEMICALS",
      field: "quantity",
      sheet: "Data",
      cell: "B2",
      rows: 4,
    },
    {
      dataset: "CHEMICALS",
      field: "ghs02",
      sheet: "Data",
      cell: "C2",
      rows: 4,
    },
  ],
  ["Data"],
);
assert.throws(() => validateMappings([...mappings, mappings[0]], ["Data"]));
const generated = generateHsaWorkbook(
  base,
  mappings,
  {
    CHEMICALS: [
      { name: "Product & <test>", quantity: 9, ghs02: "X" },
      { name: "Missing quantity", quantity: null, ghs02: null },
    ],
  },
  ["Maximum storage not supplied"],
  "HSA test",
);
const next = XLSX.read(generated, { type: "array", cellStyles: true });
assert.equal(next.Sheets.Data.A2.v, "Product & <test>");
assert.equal(next.Sheets.Data.B2.v, 9);
assert.equal(next.Sheets.Data.B3?.v ?? "", "");
assert.equal(next.Sheets.Data.A4?.v ?? "", "");
assert.equal(next.Sheets.Data.D2.f, "B2*2");
assert.equal(next.Workbook?.Names?.[0].Sheet, 0);
assert.equal(next.SheetNames.at(-1), "Validação HSA");
const out = openHsaWorkbook(generated);
assert.deepEqual(
  out["xl/media/protected.bin"],
  parts["xl/media/protected.bin"],
);
assert.ok(strFromU8(out["xl/styles.xml"]).includes("FFFFE699"));
assert.equal(next.Sheets.Data.C2.s?.fgColor?.rgb, "FFE699");
const xml = new DOMParser().parseFromString(
  strFromU8(out["xl/worksheets/sheet1.xml"]),
  "application/xml",
);
assert.equal(
  xml.getElementsByTagName("dimension")[0].getAttribute("ref"),
  "A1:D5",
);
assert.throws(() =>
  openHsaWorkbook(
    zipSync({
      ...parts,
      "xl/externalLinks/externalLink1.xml": strToU8("external"),
    }),
  ),
);
console.log(
  "PASS: regulatory thresholds, hermetic label, Annex II, detector intervals, Lisbon calendar/DST, effective hours, numeric validation; Excel values, missing data, scoped names, formulas, assets, pictogram fills, used range and unsafe-model rejection.",
);
