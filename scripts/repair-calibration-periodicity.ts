import { loadEnvConfig } from "@next/env";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { calibrationDescription } from "@/lib/calibration-description";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), dir = "outputs/calibration-import";
  try {
    const sourceFile = readdirSync(dir).filter(name => name.endsWith("-result.json")).find(name => {
      const report = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
      return report.imported?.length === 184 && /modelo_calibracoes\.csv$/i.test(report.source);
    });
    if (!sourceFile) throw new Error("Original import report not found.");
    const report = JSON.parse(readFileSync(`${dir}/${sourceFile}`, "utf8")) as { imported: { id: string; title: string }[] };
    const before = await db.calibrationLog.findMany({ where: { id: { in: report.imported.map(row => row.id) } }, include: { documents: true, equipment: true } });
    assert.equal(before.length, 184);
    const changes = before.flatMap(row => {
      const original = report.imported.find(source => source.id === row.id)!;
      const fields = calibrationDescription(original.title);
      return fields.periodicity && !row.periodicity && row.title === original.title ? [{ id: row.id, updatedAt: row.updatedAt, oldTitle: row.title, ...fields }] : [];
    });
    console.log(JSON.stringify({ candidates: before.length, titlesToRepair: changes.length }));
    if (!process.argv.includes("--apply")) return;
    const backup = `${dir}/periodicity-repair-before.json`;
    if (!existsSync(backup)) writeFileSync(backup, JSON.stringify(before, null, 2));
    await db.$transaction(async tx => {
      for (const change of changes) {
        const result = await tx.calibrationLog.updateMany({ where: { id: change.id, title: change.oldTitle, periodicity: null, updatedAt: change.updatedAt }, data: { title: change.title, periodicity: change.periodicity } });
        assert.equal(result.count, 1, "A record changed during repair; transaction rolled back.");
      }
    }, { timeout: 60000 });
    const after = await db.calibrationLog.findMany({ where: { id: { in: before.map(row => row.id) } }, include: { documents: true, equipment: true } });
    for (const row of after) {
      const original = before.find(old => old.id === row.id)!;
      const strip = (value: typeof row) => { const { title, periodicity, updatedAt, ...rest } = value; void title; void periodicity; void updatedAt; return rest; };
      assert.deepEqual(strip(row), strip(original), "Only calibration description and periodicity may change.");
      const change = changes.find(item => item.id === row.id);
      if (change) { assert.equal(row.title, change.title); assert.equal(row.periodicity, change.periodicity); }
    }
    writeFileSync(`${dir}/periodicity-repair-result.json`, JSON.stringify({ repaired: changes.length, preserved: "dates, certificates, approval, active status, documents, equipment and notes", after }, null, 2));
    console.log(`PASS: ${changes.length} imported descriptions repaired; all other record and equipment fields preserved.`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
