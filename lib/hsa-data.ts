import { getPrisma } from "@/lib/prisma";
import {
  addCalendarMonths,
  fgasAssessment,
  followupWindow,
} from "@/lib/hsa-fgas";

export async function hsaCircuits() {
  const rows = await getPrisma().hsaCircuit.findMany({
    include: {
      profile: {
        include: {
          equipment: { select: { id: true, name: true, code: true } },
        },
      },
      events: { where: { voidedAt: null }, orderBy: { occurredAt: "desc" } },
      incidents: { orderBy: { detectedAt: "desc" } },
    },
    orderBy: { name: "asc" },
  });
  return rows.map((c) => {
    const detectorFailed =
      c.events.find((e) => e.kind === "DETECTOR")?.result === "FAIL";
    const assessment = fgasAssessment({
      ...c,
      detector: c.detector && !detectorFailed,
      chargeKg: Number(c.chargeKg),
      gwp: c.gwp == null ? null : Number(c.gwp),
    });
    const last = c.events.find(
      (e) => ["CHECK", "FOLLOWUP"].includes(e.kind) && e.result === "PASS",
    );
    // A commissioned circuit without a documented check is due now, not a year later.
    const nextDue = assessment.required
      ? last
        ? addCalendarMonths(last.occurredAt, assessment.months!)
        : c.commissionedAt
      : null;
    return { ...c, assessment, nextDue, detectorFailed };
  });
}
export type HsaCircuitView = Awaited<ReturnType<typeof hsaCircuits>>[number];
export function hsaDueItems(circuits: HsaCircuitView[], now = new Date()) {
  return circuits
    .filter((c) => c.active && c.profile.containsGas)
    .flatMap((c) => {
      const items: {
        key: string;
        circuitId: string;
        equipmentId: string;
        title: string;
        due: Date;
        urgent: boolean;
      }[] = [];
      const push = (key: string, title: string, due: Date, urgent = false) =>
        items.push({
          key,
          circuitId: c.id,
          equipmentId: c.profile.equipmentId,
          title: `${c.profile.equipment.code || c.profile.equipment.name} · ${c.name} · ${title}`,
          due,
          urgent,
        });
      if (!c.confirmed || c.assessment.required == null)
        push(
          "classification",
          "Enquadramento por confirmar",
          c.createdAt,
          true,
        );
      if (c.nextDue) push("check", "Pesquisa de fugas", c.nextDue);
      if (c.assessment.detectorRequired && !c.detector)
        push(
          "detector-required",
          "Sistema de deteção obrigatório em falta",
          c.createdAt,
          true,
        );
      if (c.detectorFailed)
        push(
          "detector-failed",
          "Sistema de deteção não conforme",
          c.events.find((e) => e.kind === "DETECTOR")!.occurredAt,
          true,
        );
      if (c.detector)
        push(
          "detector-test",
          "Teste do sistema de deteção",
          c.detectorTestAt
            ? addCalendarMonths(c.detectorTestAt, 12)
            : c.createdAt,
        );
      for (const i of c.incidents.filter((i) => !i.verifiedAt)) {
        if (!i.repairedAt) push(i.id, "Fuga por reparar", i.detectedAt, true);
        else
          push(
            i.id,
            "Verificação após reparação",
            followupWindow(i.repairedAt).deadline,
          );
      }
      return items.filter(
        (i) => i.urgent || i.due.valueOf() - now.valueOf() <= 30 * 86400000,
      );
    })
    .sort((a, b) => a.due.valueOf() - b.due.valueOf());
}
