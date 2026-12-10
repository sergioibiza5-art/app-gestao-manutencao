import { createHash } from "node:crypto";

export type ProductionEquipmentOption = { id: string; code: string | null; name: string; status: string; productionEnabled: boolean };
export function productionEquipmentRevision(equipment: { id: string; productionEnabled: boolean }[]) {
  const sorted = equipment.map(e => `${e.id}:${Number(e.productionEnabled)}`).sort();
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}
