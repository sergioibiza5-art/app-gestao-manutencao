import { loadEnvConfig } from "@next/env";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { parseCalibrationImport } from "@/lib/calibration-import";
import { saveCalibrationImport } from "@/lib/calibration-import-service";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "qa-cal-import-" + randomBytes(5).toString("hex");
  let equipmentId: string | undefined, userId: string | undefined;
  try {
    if (process.argv[2]) {
      const rows = parseCalibrationImport(readFileSync(process.argv[2]), process.argv[2]);
      const equipment = await db.equipment.findMany({ select: { code: true, name: true } });
      const unmatched = rows.filter(row => !equipment.some(e => row.code ? e.code?.toUpperCase() === row.code.toUpperCase() : e.name.toLocaleLowerCase("pt-PT") === row.equipmentName.toLocaleLowerCase("pt-PT")));
      console.log(JSON.stringify({ sourceReadOnly: true, rows: rows.length, matched: rows.length - unmatched.length, unmatchedCount: unmatched.length, unmatchedExamples: unmatched.slice(0, 5).map(r => ({ line: r.line, code: r.code })), firstDate: rows[0].calibrationDate.toISOString().slice(0, 10), firstEquipment: rows[0].equipmentName }));
    }
    const user = await db.user.create({ data: { name: tag, role: "ADMIN", email: "", password: tag } }); userId = user.id;
    const equipment = await db.equipment.create({ data: { name: tag, code: tag, category: "QA" } }); equipmentId = equipment.id;
    const old = await db.calibrationLog.create({ data: { equipmentId, title: "Original", calibrationDate: new Date("2025-01-26"), active: true } });
    const [row] = parseCalibrationImport(Buffer.from(`codigo_equipamento;data_calibracao;proxima_validade;numero_certificado;link_certificado\n${tag};26/01/2026;26/01/2027;CERT-QA;https://example.com/cert.pdf`), "t.csv");
    await assert.rejects(() => saveCalibrationImport([row, { ...row, line: 3, code: tag + "-missing" }], user.id), /Linha 3/);
    assert.equal(await db.calibrationLog.count({ where: { equipmentId } }), 1);
    assert.equal((await db.calibrationLog.findUniqueOrThrow({ where: { id: old.id } })).active, true);
    assert.deepEqual(await saveCalibrationImport([row], user.id), { imported: 1, created: 0 });
    const imported = await db.calibrationLog.findFirstOrThrow({ where: { equipmentId, active: true }, include: { documents: true } });
    assert.equal(imported.calibrationDate.toISOString().slice(0, 10), "2026-01-26");
    assert.equal(imported.nextDueDate?.toISOString().slice(0, 10), "2027-01-26");
    assert.equal(imported.userId, user.id); assert.equal(imported.documents.length, 1);
    assert.equal(imported.periodicity, null);
    assert.equal((await db.calibrationLog.findUniqueOrThrow({ where: { id: old.id } })).active, false);
    const newRow = { ...row, code: tag + "-new", equipmentName: "New QA equipment", nextDueDate: null };
    assert.deepEqual(await saveCalibrationImport([newRow], user.id, true), { imported: 1, created: 1 });
    const created = await db.equipment.findUniqueOrThrow({ where: { code: newRow.code.toUpperCase() } });
    assert.equal(created.name, newRow.equipmentName); assert.equal(created.isMeasurementMonitoring, true);
    console.log("PASS: valid date import, certificate link, actor attribution, atomic rejection of unknown equipment. Only QA fixtures changed.");
  } finally {
    const extra = await db.equipment.findUnique({ where: { code: (tag + "-new").toUpperCase() } });
    if (extra) { await db.document.deleteMany({ where: { equipmentId: extra.id } }); await db.calibrationLog.deleteMany({ where: { equipmentId: extra.id } }); await db.equipment.delete({ where: { id: extra.id } }); }
    if (equipmentId) {
      await db.document.deleteMany({ where: { equipmentId } });
      await db.calibrationLog.deleteMany({ where: { equipmentId } });
      await db.equipment.delete({ where: { id: equipmentId } });
    }
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
