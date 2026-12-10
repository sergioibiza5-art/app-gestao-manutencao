"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canConfigureProductionEquipment } from "@/lib/production";
import { productionEquipmentRevision } from "@/lib/production-equipment";

export type EquipmentSelectionResult = { error?: string; success?: boolean };
export async function saveProductionEquipment(_previous: EquipmentSelectionResult, form: FormData): Promise<EquipmentSelectionResult> {
  const user = await requireUser();
  if (!canConfigureProductionEquipment(user)) return { error: "Sem permissão para definir equipamentos de produção." };
  const scopeId = String(form.get("scopeId") || "");
  const ids = [...new Set(form.getAll("equipmentId").filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (scopeId.length > 180 || ids.length > 10000 || ids.some(id => id.length > 180)) return { error: "Seleção inválida." };
  try {
  const result = await getPrisma().$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('production-equipment-selection'))`;
    const equipment = await tx.equipment.findMany({ where: scopeId ? { id: scopeId } : {}, select: { id: true, productionEnabled: true } });
    if (scopeId && !equipment.length) return { error: "Equipamento não encontrado." };
    if (productionEquipmentRevision(equipment) !== form.get("revision")) return { error: "A seleção foi alterada entretanto. Atualiza a página antes de guardar." };
    const valid = new Set(equipment.map(e => e.id));
    if (ids.some(id => !valid.has(id))) return { error: "A seleção contém equipamentos indisponíveis. Atualiza a página." };
    await tx.equipment.updateMany({ where: { ...(scopeId ? { id: scopeId } : {}), productionEnabled: true, NOT: { id: { in: ids } } }, data: { productionEnabled: false } });
    if (ids.length) await tx.equipment.updateMany({ where: { id: { in: ids }, productionEnabled: false }, data: { productionEnabled: true } });
    return { success: true };
  });
  if (result.success) {
    revalidatePath("/producao", "layout");
    if (scopeId) revalidatePath(`/equipamentos/${scopeId}`);
    else revalidatePath("/equipamentos", "layout");
  }
  return result;
  } catch {
    return { error: "Não foi possível guardar a seleção. As escolhas foram mantidas; tenta novamente." };
  }
}
