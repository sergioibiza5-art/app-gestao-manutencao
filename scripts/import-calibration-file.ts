import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { parseCalibrationImport } from "@/lib/calibration-import";
import { saveCalibrationImport } from "@/lib/calibration-import-service";

loadEnvConfig(process.cwd());
async function main() {
  const source = process.argv[2];
  if (!source) throw new Error("Specify a source file; add --apply to import.");
  const bytes = readFileSync(source), hash = createHash("sha256").update(bytes).digest("hex"), rows = parseCalibrationImport(bytes, source), db = getPrisma();
  const dir = "outputs/calibration-import", prefix = `${dir}/${hash}`;
  try {
    const equipment = await db.equipment.findMany({ select: { id: true, code: true, name: true } });
    const relevant = equipment.filter(e => rows.some(r => r.code ? r.code.toUpperCase() === e.code?.toUpperCase() : r.equipmentName.toLowerCase() === e.name.toLowerCase()));
    const currentLogs = await db.calibrationLog.findMany({ where: { equipmentId: { in: relevant.map(e => e.id) } }, include: { documents: true } });
    const preview = { source, hash, rows: rows.length, existingEquipment: relevant.length, missingEquipmentCodes: [...new Set(rows.filter(r => !relevant.some(e => e.code?.toUpperCase() === r.code.toUpperCase())).map(r => r.code))], missingDueDate: rows.filter(r => !r.nextDueDate).map(r => ({ line: r.line, code: r.code })), equipmentBefore: relevant, calibrationsBefore: currentLogs, parsedRows: rows };
    mkdirSync(dir, { recursive: true });
    if (!existsSync(prefix + "-before.json")) writeFileSync(prefix + "-before.json", JSON.stringify(preview, null, 2));
    console.log(JSON.stringify({ rows: preview.rows, existingEquipment: preview.existingEquipment, toCreate: preview.missingEquipmentCodes.length, noDueDate: preview.missingDueDate.length }));
    if (!process.argv.includes("--apply")) return;
    if (existsSync(prefix + "-result.json")) throw new Error("This file was already imported by this script. Review the saved result before any repeat.");
    const actorId = process.env.CALIBRATION_IMPORT_ACTOR_ID;
    if (!actorId) throw new Error("Set CALIBRATION_IMPORT_ACTOR_ID to the authorizing administrator.");
    const actor = await db.user.findUniqueOrThrow({ where: { id: actorId } });
    if (!actor.active || actor.role !== "ADMIN" || actor.productionCoordinator) throw new Error("Expected active administrator.");
    const started = new Date(), result = await saveCalibrationImport(rows, actor.id, true);
    const imported = await db.calibrationLog.findMany({ where: { userId: actor.id, createdAt: { gte: started }, equipment: { code: { in: rows.map(r => r.code.toUpperCase()) } } }, include: { equipment: { select: { code: true, name: true } } } });
    writeFileSync(prefix + "-result.json", JSON.stringify({ source, hash, actorId: actor.id, started, result, imported }, null, 2));
    if (imported.length !== rows.length) throw new Error("Import committed, but the result count needs manual verification. Do not retry.");
    console.log(JSON.stringify({ ...result, verifiedRows: imported.length, noDueDate: imported.filter(r => !r.nextDueDate).length }));
  } finally { await db.$disconnect(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
