import { getPrisma } from "@/lib/prisma";
import { CalibrationImportError, type CalibrationImportRow } from "@/lib/calibration-import";

export async function saveCalibrationImport(rows: CalibrationImportRow[], userId: string, createMissing = false) {
  const db = getPrisma();
  return db.$transaction(async tx => {
    const equipment = await tx.equipment.findMany({ select: { id: true, code: true, name: true } });
    const resolved = rows.map(row => {
      const matches = equipment.filter(e => row.code ? e.code?.toUpperCase() === row.code.toUpperCase() : e.name.toLocaleLowerCase("pt-PT") === row.equipmentName.toLocaleLowerCase("pt-PT"));
      if (matches.length > 1 || (!matches.length && (!createMissing || !row.code || !row.equipmentName))) throw new CalibrationImportError(`Linha ${row.line}: equipamento "${row.code || row.equipmentName}" ${matches.length ? "ambíguo; indica o código interno" : createMissing ? "não encontrado; indica código e nome para o criar" : "não encontrado"}. Nenhuma calibração foi importada.`);
      return { row, equipment: matches[0] || null };
    });
    const created = new Map<string, { id: string; name: string }>();
    for (const { row, equipment } of resolved) {
      let target: { id: string; name: string } | undefined = equipment || created.get(row.code.toUpperCase());
      if (!target) {
        target = await tx.equipment.create({ data: { code: row.code.toUpperCase(), name: row.equipmentName, category: "Metrologia", isMeasurementMonitoring: true }, select: { id: true, name: true } });
        created.set(row.code.toUpperCase(), target);
      }
      await tx.calibrationLog.updateMany({ where: { equipmentId: target.id }, data: { active: false } });
      await tx.calibrationLog.create({ data: {
        equipmentId: target.id, userId, title: row.title, periodicity: row.periodicity, certificateNo: row.certificateNo,
        calibrationDate: row.calibrationDate, nextDueDate: row.nextDueDate, nextDueDateManual: row.nextDueDateManual, result: row.result,
        approved: row.approved, active: true, notes: row.notes,
        documents: row.fileUrl ? { create: { title: row.fileName || `Certificado ${row.certificateNo || row.title || target.name}`, type: "CERTIFICATE", fileUrl: row.fileUrl, fileName: row.fileName, equipmentId: target.id } } : undefined,
      } });
    }
    return { imported: resolved.length, created: created.size };
  }, { timeout: 60000 });
}
