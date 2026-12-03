import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { chemicalTypes } from "@/lib/product-types";
import { chemicalMeasurement } from "@/lib/chemical-volume";
import { lisbonDate } from "@/lib/chemical-report-utils";
import { monthlyChemicalEntryTypes } from "@/lib/chemical-monthly-report";
import { eventKinds, isGasDetection } from "@/lib/hsa-fgas";
import { hsaCircuits } from "@/lib/hsa-data";
import type { HsaRows } from "@/lib/hsa-workbook";

export async function hsaReportData(kind: string, year: number) {
  const db = getPrisma(),
    missing: string[] = [],
    data: HsaRows = {};
  const [chemicals, stock] = await Promise.all([
    db.hsaChemical.findMany({ orderBy: { name: "asc" } }),
    db.consumable.findMany({
      where: { productType: { in: chemicalTypes } },
      select: {
        id: true,
        name: true,
        unit: true,
        packageQuantity: true,
        packageUnit: true,
      },
    }),
  ]);
  const stockById = new Map(stock.map((s) => [s.id, s]));
  const movements =
    kind === "MATRIX"
      ? await db.consumableMovement.findMany({
          where: {
            type: { in: monthlyChemicalEntryTypes },
            quantity: { gt: 0 },
            date: {
              gte: new Date(`${year - 1}-12-31T00:00:00Z`),
              lt: new Date(`${year + 1}-01-02T00:00:00Z`),
            },
            consumable: { productType: { in: chemicalTypes } },
          },
          select: { consumableId: true, quantity: true, date: true },
        })
      : [];
  const sums = new Map<string, Prisma.Decimal>();
  for (const m of movements) {
    const date = lisbonDate(m.date);
    if (date.slice(0, 4) !== String(year)) continue;
    sums.set(
      m.consumableId,
      (sums.get(m.consumableId) || new Prisma.Decimal(0)).plus(m.quantity),
    );
  }
  if (["MATRIX", "SEVESO"].includes(kind)) {
    if (!chemicals.length)
      missing.push("Nenhum produto registado nos dados HSA.");
    const linked = new Set(chemicals.map((c) => c.consumableId));
    for (const s of stock)
      if (!linked.has(s.id))
        missing.push(`${s.name}: falta ficha HSA ligada ao inventário.`);
    data.CHEMICALS = chemicals.map((c) => {
      if (!c.verified)
        missing.push(`${c.name}: FDS/classificação por validar.`);
      const categories = c.categories.split(/[;,\s]+/).filter(Boolean);
      const stock = c.consumableId ? stockById.get(c.consumableId) : null;
      const quantity = stock
        ? sums.get(stock.id) || new Prisma.Decimal(0)
        : null;
      const measurement = stock
        ? chemicalMeasurement(stock, quantity!.toString())
        : null;
      if (kind === "MATRIX" && !stock)
        missing.push(
          `${c.name}: sem ligação ao inventário; entradas não calculadas.`,
        );
      if (
        kind === "MATRIX" &&
        stock &&
        measurement?.totalLitres == null &&
        measurement?.totalKilograms == null
      )
        missing.push(
          `${c.name}: unidade/capacidade da embalagem por configurar.`,
        );
      if (
        kind === "SEVESO" &&
        (c.maximumKg == null || !c.storage || !c.physicalState)
      )
        missing.push(
          `${c.name}: máximo armazenado, estado físico ou armazenagem em falta.`,
        );
      const row: Record<string, string | number | null> = {
        name: c.name,
        reference: c.reference,
        fdsDate: c.fdsDate ? lisbonDate(c.fdsDate) : null,
        hazards: c.hazards,
        categories: c.verified
          ? c.categories || "Sem classificação Seveso aplicável"
          : "Por validar",
        applicable: c.verified
          ? categories.length
            ? "S"
            : "N"
          : "Por validar",
        ler: c.ler,
        quantity: quantity == null ? null : Number(quantity),
        unit: stock?.unit || null,
        packageQuantity:
          stock?.packageQuantity == null ? null : Number(stock.packageQuantity),
        measure:
          measurement?.totalLitres != null
            ? "Volume (L)"
            : measurement?.totalKilograms != null
              ? "Peso (kg)"
              : null,
        total:
          measurement?.totalLitres != null
            ? Number(measurement.totalLitres)
            : measurement?.totalKilograms != null
              ? Number(measurement.totalKilograms)
              : null,
        maximumTonnes:
          c.maximumKg == null ? null : Number(c.maximumKg.div(1000)),
        physicalState: c.physicalState,
        storage: c.storage,
        designated: c.designated || "não",
      };
      for (const section of ["H", "P", "E", "O"])
        row[section] =
          categories.filter((x) => x.startsWith(section)).join("; ") || null;
      if (categories.filter((x) => x.startsWith("H")).length > 1)
        row.H = categories.includes("H1")
          ? "H1"
          : categories.includes("H2")
            ? "H2"
            : "H3";
      if (categories.filter((x) => x.startsWith("P")).length > 1)
        missing.push(
          `${c.name}: várias categorias físicas; confirmar o menor limiar na configuração do formulário.`,
        );
      for (let i = 1; i <= 9; i++)
        row[`ghs0${i}`] = c.pictograms.toUpperCase().includes(`GHS0${i}`)
          ? "X"
          : null;
      return row;
    });
  }
  if (kind === "MATRIX") {
    const resources = [
      "WATER",
      "ELECTRICITY",
      "GASOLINE",
      "DIESEL",
      "VEHICLE_ELECTRICITY",
    ];
    const records = await db.hsaConsumption.findMany({
      where: { month: { startsWith: String(year) + "-" } },
    });
    for (const resource of resources) {
      data[resource] = Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, "0")}`;
        const r = records.find(
          (r) => r.month === month && r.resource === resource,
        );
        if (!r) missing.push(`${resource} · ${month}: consumo não registado.`);
        return {
          month: month + "-01",
          quantity: r ? Number(r.quantity) : null,
          unit: r?.unit || null,
          cost: r?.cost == null ? null : Number(r.cost),
          invoice: r?.invoice || null,
          notes: r?.notes || null,
        };
      });
    }
  }
  if (kind === "FGAS") {
    const [circuits, openings] = await Promise.all([
      hsaCircuits(),
      db.hsaGasOpening.findMany({ where: { year } }),
    ]);
    data.GASES = [];
    data.EVENTS = [];
    for (const c of circuits) {
      const events = c.events.filter(
        (e) => Number(lisbonDate(e.occurredAt).slice(0, 4)) === year,
      );
      if (
        !c.active &&
        !events.length &&
        !openings.some((o) => o.circuitId === c.id)
      )
        continue;
      if (Number(lisbonDate(c.commissionedAt).slice(0, 4)) > year) continue;
      if (!c.confirmed || c.assessment.required == null)
        missing.push(`${c.name}: enquadramento por confirmar.`);
      const opening = openings.find((o) => o.circuitId === c.id);
      if (!opening)
        missing.push(
          `${c.name}: quantidade em 1 de janeiro de ${year} por confirmar.`,
        );
      const losses = new Map<string, Prisma.Decimal>();
      for (const e of events) {
        const key = e.incidentId || e.id;
        if (e.lostKg != null && !losses.has(key)) losses.set(key, e.lostKg);
      }
      const unknownLoss = events.some(
        (e) => isGasDetection(e) && !losses.has(e.incidentId || e.id),
      );
      if (unknownLoss)
        missing.push(`${c.name}: fuga com quantidade perdida desconhecida.`);
      const sum = (
        field:
          | "chargedKg"
          | "recoveredKg"
          | "lostKg"
          | "chargedNewKg"
          | "chargedRecycledKg"
          | "chargedReclaimedKg",
        use?: string,
      ) =>
        events
          .filter((e) => !use || e.recoveryUse === use)
          .reduce((n, e) => n.plus(e[field] || 0), new Prisma.Decimal(0))
          .toNumber();
      data.GASES.push({
        equipment: c.profile.equipment.code || c.profile.equipment.name,
        circuit: c.name,
        gas: c.gas,
        kg: Number(c.chargeKg),
        co2: c.assessment.tonnes,
        openingKg: opening ? Number(opening.kg) : null,
        chargedKg: sum("chargedKg"),
        chargedNewKg: events
          .reduce(
            (s, e) =>
              s.plus(
                e.kind === "VISIT"
                  ? e.chargedNewKg || 0
                  : e.gasOrigin === "NEW"
                    ? e.chargedKg || 0
                    : 0,
              ),
            new Prisma.Decimal(0),
          )
          .toNumber(),
        chargedRecycledKg: events
          .reduce(
            (s, e) =>
              s.plus(
                e.kind === "VISIT"
                  ? e.chargedRecycledKg || 0
                  : e.gasOrigin === "RECYCLED"
                    ? e.chargedKg || 0
                    : 0,
              ),
            new Prisma.Decimal(0),
          )
          .toNumber(),
        chargedReclaimedKg: events
          .reduce(
            (s, e) =>
              s.plus(
                e.kind === "VISIT"
                  ? e.chargedReclaimedKg || 0
                  : e.gasOrigin === "RECLAIMED"
                    ? e.chargedKg || 0
                    : 0,
              ),
            new Prisma.Decimal(0),
          )
          .toNumber(),
        recoveredKg: sum("recoveredKg"),
        lostKg: unknownLoss
          ? null
          : [...losses.values()]
              .reduce((n, value) => n.plus(value), new Prisma.Decimal(0))
              .toNumber(),
        same: sum("recoveredKg", "SAME"),
        other: sum("recoveredKg", "OTHER"),
        recycle: sum("recoveredKg", "RECYCLE"),
        reclaim: sum("recoveredKg", "RECLAIM"),
        destroy: sum("recoveredKg", "DESTROY"),
      });
      for (const e of events)
        data.EVENTS.push({
          equipment: c.profile.equipment.code || c.profile.equipment.name,
          circuit: c.name,
          gas: c.gas,
          kind: eventKinds[e.kind as keyof typeof eventKinds],
          date: lisbonDate(e.occurredAt),
          chargedKg: e.chargedKg == null ? null : Number(e.chargedKg),
          recoveredKg: e.recoveredKg == null ? null : Number(e.recoveredKg),
          lostKg: e.lostKg == null ? null : Number(e.lostKg),
          lossMethod: e.lossMethod,
          company: e.company,
          technician: e.technician,
          certificate: e.certificate,
          description: e.description,
          serviceReference: e.serviceReference,
          searchPerformed:
            e.searchPerformed || ["CHECK", "FOLLOWUP"].includes(e.kind)
              ? "Sim"
              : "Não",
          result: e.result,
          chargedNewKg: e.chargedNewKg == null ? null : Number(e.chargedNewKg),
          chargedRecycledKg:
            e.chargedRecycledKg == null ? null : Number(e.chargedRecycledKg),
          chargedReclaimedKg:
            e.chargedReclaimedKg == null ? null : Number(e.chargedReclaimedKg),
        });
    }
    if (!data.GASES.length)
      missing.push(
        "Sem circuitos de gases fluorados registados para o período.",
      );
  }
  return { data, missing };
}
