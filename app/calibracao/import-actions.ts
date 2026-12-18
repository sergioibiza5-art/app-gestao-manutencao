"use server";

import { revalidatePath } from "next/cache";
import { requireCanSgq } from "@/lib/auth";
import { CalibrationImportError, parseCalibrationImport } from "@/lib/calibration-import";
import { saveCalibrationImport } from "@/lib/calibration-import-service";

export async function importCalibrations(_previous: { error?: string; success?: string }, formData: FormData) {
  const user = await requireCanSgq();
  try {
    const file = formData.get("file");
    if (!(file instanceof File) || !file.size) throw new CalibrationImportError("Seleciona um ficheiro Excel (.xlsx) ou CSV.");
    if (file.size > 2_000_000) throw new CalibrationImportError("O ficheiro não pode exceder 2 MB.");
    const rows = parseCalibrationImport(new Uint8Array(await file.arrayBuffer()), file.name);
    const result = await saveCalibrationImport(rows, user.id, formData.get("createMissing") === "true");
    revalidatePath("/calibracao");
    revalidatePath("/equipamentos");
    return { success: `${result.imported} calibração(ões) importada(s) com sucesso. ${result.created} equipamento(s) criado(s).` };
  } catch (error) {
    if (error instanceof CalibrationImportError) return { error: error.message };
    console.error("Calibration import failed", error);
    return { error: "Não foi possível concluir a importação. Nenhuma calibração foi importada. Tenta novamente." };
  }
}
