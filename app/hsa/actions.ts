"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import {
  circuitCategories,
  eventKinds,
  parseHsaNumber,
  recoveryUses,
  validateFollowup,
} from "@/lib/hsa-fgas";
import {
  formatLisbonDateTimeInput,
  parseLisbonDateTimeInput,
} from "@/lib/lisbon-time";
import * as XLSX from "xlsx";
import { openHsaWorkbook } from "@/lib/hsa-workbook";
import { chemicalTypes } from "@/lib/product-types";
import { selectedGasPreset } from "@/lib/hsa-gas-catalog";
import type { HsaFormState } from "@/lib/hsa-form-state";
import {
  gasEventDateInput,
  gasEventRevision,
  replayGasIncident,
} from "@/lib/hsa-gas-history";

const text = (f: FormData, k: string) => String(f.get(k) || "").trim();
const flag = (f: FormData, k: string) => f.get(k) === "on";
const num = (f: FormData, k: string, optional = false) =>
  parseHsaNumber(f.get(k), optional);
function required(f: FormData, k: string) {
  const s = text(f, k);
  if (!s || s.length > 10000)
    throw new Error("Preenche os campos obrigatórios.");
  return s;
}
function date(f: FormData, k: string, optional = false) {
  const t = text(f, k);
  if (!t && optional) return null;
  const d = parseLisbonDateTimeInput(t.length === 10 ? t + "T12:00" : t);
  if (
    !d ||
    !formatLisbonDateTimeInput(d).startsWith(t.slice(0, 16)) ||
    d > new Date(Date.now() + 60000)
  )
    throw new Error("Data inválida ou futura.");
  return d;
}
function url(f: FormData, k: string) {
  const s = text(f, k);
  if (s && !/^https:\/\//i.test(s))
    throw new Error("Usa uma ligação HTTPS para o comprovativo.");
  return s;
}
async function change(
  f: FormData,
  fn: (actor: string) => Promise<void>,
): Promise<void>;
async function change(
  f: FormData,
  fn: (actor: string) => Promise<void>,
  inline: true,
): Promise<HsaFormState>;
async function change(
  f: FormData,
  fn: (actor: string) => Promise<void>,
  inline = false,
): Promise<void | HsaFormState> {
  const u = await requireHsa();
  const equipment = text(f, "equipmentId");
  const target = equipment
    ? `/hsa/gases/${encodeURIComponent(equipment)}`
    : "/hsa/dados";
  try {
    await fn(u.id);
  } catch (e) {
    const message =
      e instanceof Error && !e.name.startsWith("Prisma")
        ? e.message
        : "Não foi possível guardar o registo.";
    if (inline) return { error: message.slice(0, 250) };
    redirect(`${target}?error=${encodeURIComponent(message.slice(0, 250))}`);
  }
  revalidatePath("/hsa", "layout");
  if (equipment) revalidatePath(`/equipamentos/${equipment}`);
  if (inline) return { success: true };
  redirect(`${target}?saved=1`);
}
export async function saveHsaEquipment(f: FormData) {
  await change(f, async (actor) => {
    const db = getPrisma(),
      equipmentId = required(f, "equipmentId"),
      containsGas = flag(f, "containsGas");
    await db.$transaction(async (tx) => {
      if (
        !(await tx.equipment.findUnique({
          where: { id: equipmentId },
          select: { id: true },
        }))
      )
        throw new Error("Equipamento não encontrado.");
      const old = await tx.hsaEquipment.findUnique({
        where: { equipmentId },
        include: { circuits: { where: { active: true } } },
      });
      if (!containsGas && old?.circuits.length)
        throw new Error(
          "Inativa primeiro os circuitos; o histórico será conservado.",
        );
      const profile = await tx.hsaEquipment.upsert({
        where: { equipmentId },
        create: { equipmentId, containsGas },
        update: { containsGas },
      });
      await tx.hsaAudit.create({
        data: {
          actorId: actor,
          entity: "equipment",
          entityId: equipmentId,
          action: "UPDATE",
          data: {
            before: old?.containsGas ?? false,
            after: profile.containsGas,
          },
        },
      });
    });
  });
}
export async function saveCircuit(f: FormData) {
  await change(f, async (actor) => {
    const db = getPrisma(),
      equipmentId = required(f, "equipmentId"),
      id = text(f, "id");
    const preset = selectedGasPreset(text(f, "gasPreset"));
    const annex = preset?.annex || required(f, "annex"),
      category = required(f, "category");
    if (
      !["I", "II1", "UNKNOWN"].includes(annex) ||
      !Object.hasOwn(circuitCategories, category)
    )
      throw new Error("Tipo de gás ou equipamento inválido.");
    const gwp = preset?.gwp ?? num(f, "gwp", true),
      gwpSource = preset?.source || text(f, "gwpSource");
    if (gwp != null && (!gwpSource || gwp <= 0))
      throw new Error("Indica um PAG positivo e a respetiva fonte.");
    const confirmed = flag(f, "confirmed"),
      confirmation = text(f, "confirmation");
    if (
      confirmed &&
      (!confirmation || annex === "UNKNOWN" || (annex === "I" && gwp == null))
    )
      throw new Error("Completa os dados e a fundamentação do enquadramento.");
    const data = {
      name: required(f, "name"),
      gas: preset?.gas || required(f, "gas"),
      annex,
      category,
      gwp,
      gwpSource,
      chargeKg: num(f, "chargeKg")!,
      hermetic: flag(f, "hermetic"),
      hermeticLabel: flag(f, "hermeticLabel"),
      residential: flag(f, "residential"),
      detector: flag(f, "detector"),
      commissionedAt: date(f, "commissionedAt")!,
      confirmed,
      confirmation,
      active: flag(f, "active"),
    };
    if (data.hermeticLabel && !data.hermetic)
      throw new Error("Confirma o equipamento hermeticamente fechado.");
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${equipmentId}))`;
      const profile = await tx.hsaEquipment.findUnique({
        where: { equipmentId },
      });
      if (!profile?.containsGas)
        throw new Error(
          "Marca primeiro que o equipamento contém gases fluorados.",
        );
      const before = id
        ? await tx.hsaCircuit.findFirst({
            where: { id, profileId: profile.id },
          })
        : null;
      if (id && !before) throw new Error("Circuito não encontrado.");
      if (id && !text(f, "reason"))
        throw new Error("Indica o motivo da alteração.");
      const circuit = id
        ? await tx.hsaCircuit.update({ where: { id }, data })
        : await tx.hsaCircuit.create({
            data: { ...data, profileId: profile.id },
          });
      await tx.hsaAudit.create({
        data: {
          actorId: actor,
          entity: "circuit",
          entityId: circuit.id,
          action: id ? "UPDATE" : "CREATE",
          reason: text(f, "reason"),
          data: JSON.parse(JSON.stringify({ before, after: circuit })),
        },
      });
    });
  });
}
function gasEventInput(f: FormData) {
  const kind = required(f, "kind"),
    occurredAt = date(f, "occurredAt")!;
  if (!Object.hasOwn(eventKinds, kind))
    throw new Error("Intervenção inválida.");
  const lostKg = num(f, "lostKg", true),
    chargedKg = num(f, "chargedKg", true),
    recoveredKg = num(f, "recoveredKg", true),
    lossMethod = text(f, "lossMethod") || "UNKNOWN";
  if (
    !["UNKNOWN", "MEASURED", "ESTIMATED"].includes(lossMethod) ||
    (lostKg != null && lossMethod === "UNKNOWN") ||
    (lostKg == null && lossMethod !== "UNKNOWN")
  )
    throw new Error("Indica se a perda foi medida, estimada ou desconhecida.");
  const gasOrigin = text(f, "gasOrigin") || "NEW",
    recoveryUse = text(f, "recoveryUse"),
    recoveryPlant = text(f, "recoveryPlant");
  if (!["NEW", "RECYCLED", "RECLAIMED"].includes(gasOrigin))
    throw new Error("Origem do gás inválida.");
  if (chargedKg && gasOrigin !== "NEW" && !recoveryPlant)
    throw new Error(
      "Identifica a instalação de reciclagem/valorização e certificado aplicável.",
    );
  if (recoveredKg && !Object.hasOwn(recoveryUses, recoveryUse))
    throw new Error("Indica o destino do gás recuperado.");
  if (
    (kind === "CHARGE" && !(chargedKg && chargedKg > 0)) ||
    (kind === "RECOVERY" && !(recoveredKg && recoveredKg > 0))
  )
    throw new Error("Indica a quantidade movimentada.");
  const result = text(f, "result");
  if (
    ["CHECK", "FOLLOWUP", "DETECTOR"].includes(kind) &&
    !["PASS", "FAIL"].includes(result)
  )
    throw new Error("Indica o resultado da verificação.");
  return {
    kind,
    occurredAt,
    result,
    description: required(f, "description"),
    lostKg,
    lossMethod,
    chargedKg,
    recoveredKg,
    recoveryUse,
    recoveryPlant,
    gasOrigin,
    operatingHours: num(f, "operatingHours", true),
    technician: required(f, "technician"),
    company: required(f, "company"),
    certificate: required(f, "certificate"),
    companyCertificate: text(f, "companyCertificate"),
    evidenceUrl: url(f, "evidenceUrl"),
  };
}
export async function recordGasEvent(_previous: HsaFormState, f: FormData) {
  return change(
    f,
    async (actor) => {
      const db = getPrisma(),
        circuitId = required(f, "circuitId"),
        equipmentId = required(f, "equipmentId");
      const data = { ...gasEventInput(f), createdById: actor };
      const { kind, occurredAt, description, result, operatingHours } = data;
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${circuitId}))`;
        const circuit = await tx.hsaCircuit.findFirst({
          where: {
            id: circuitId,
            active: true,
            profile: { equipmentId, containsGas: true },
          },
        });
        if (!circuit || occurredAt < circuit.commissionedAt)
          throw new Error(
            "Circuito inválido ou data anterior à entrada em serviço.",
          );
        if (kind === "DETECTOR" && !circuit.detector)
          throw new Error(
            "Este circuito não tem sistema automático de deteção registado.",
          );
        let incidentId = text(f, "incidentId") || null;
        if (["REPAIR", "FOLLOWUP"].includes(kind)) {
          const incident = incidentId
            ? await tx.hsaIncident.findFirst({
                where: { id: incidentId, circuitId, verifiedAt: null },
              })
            : null;
          if (!incident || occurredAt < incident.detectedAt)
            throw new Error("Seleciona uma fuga pendente deste circuito.");
          const latest = await tx.hsaGasEvent.findFirst({
            where: { incidentId, voidedAt: null },
            orderBy: { occurredAt: "desc" },
            select: { occurredAt: true },
          });
          if (latest && occurredAt < latest.occurredAt)
            throw new Error(
              "A intervenção não pode ser anterior ao último registo desta fuga.",
            );
          if (kind === "REPAIR") {
            if (incident.repairedAt)
              throw new Error("Esta fuga já tem reparação registada.");
            await tx.hsaIncident.update({
              where: { id: incident.id },
              data: { repairedAt: occurredAt },
            });
          } else {
            if (!incident.repairedAt)
              throw new Error("Regista primeiro a reparação.");
            validateFollowup(incident.repairedAt, occurredAt, operatingHours);
            await tx.hsaIncident.update({
              where: { id: incident.id },
              data:
                result === "PASS"
                  ? { verifiedAt: occurredAt }
                  : { repairedAt: null },
            });
          }
        } else {
          incidentId = null;
          if (kind === "LEAK" || (kind === "CHECK" && result === "FAIL")) {
            incidentId = (
              await tx.hsaIncident.create({
                data: { circuitId, detectedAt: occurredAt, description },
              })
            ).id;
          }
        }
        const event = await tx.hsaGasEvent.create({
          data: { ...data, circuitId, incidentId },
        });
        if (kind === "DETECTOR" && result === "PASS")
          await tx.hsaCircuit.updateMany({
            where: {
              id: circuitId,
              OR: [
                { detectorTestAt: null },
                { detectorTestAt: { lt: occurredAt } },
              ],
            },
            data: { detectorTestAt: occurredAt },
          });
        await tx.hsaAudit.create({
          data: {
            actorId: actor,
            entity: "gas-event",
            entityId: event.id,
            action: "CREATE",
            data: JSON.parse(JSON.stringify(event)),
          },
        });
      });
    },
    true,
  );
}
export async function editGasEvent(_previous: HsaFormState, f: FormData) {
  return change(
    f,
    async (actor) => {
      const equipmentId = required(f, "equipmentId"),
        circuitId = required(f, "circuitId"),
        id = required(f, "eventId"),
        reason = required(f, "reason");
      const data = gasEventInput(f),
        db = getPrisma();
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${circuitId}))`;
        const before = await tx.hsaGasEvent.findFirst({
          where: {
            id,
            circuitId,
            voidedAt: null,
            circuit: { profile: { equipmentId } },
          },
        });
        if (!before)
          throw new Error(
            "Intervenção não encontrada neste equipamento/circuito.",
          );
        if (gasEventRevision(before) !== text(f, "revision"))
          throw new Error(
            "Este registo foi alterado por outra pessoa. Reabre a edição antes de guardar.",
          );
        if (data.kind !== before.kind)
          throw new Error(
            "O tipo da intervenção não pode ser alterado numa correção.",
          );
        const originalTime = gasEventDateInput(before.occurredAt);
        if (
          [
            originalTime,
            originalTime.endsWith(":00")
              ? originalTime.slice(0, -3)
              : originalTime,
          ].includes(text(f, "occurredAt"))
        )
          data.occurredAt = before.occurredAt;
        const circuit = await tx.hsaCircuit.findUniqueOrThrow({
          where: { id: circuitId },
        });
        if (data.occurredAt < circuit.commissionedAt)
          throw new Error("A data não pode ser anterior à entrada em serviço.");
        let incidentId = before.incidentId;
        if (["REPAIR", "FOLLOWUP"].includes(data.kind) && !incidentId)
          throw new Error(
            "A intervenção não tem fuga associada; é necessária revisão do registo.",
          );
        const detection =
          data.kind === "LEAK" ||
          (data.kind === "CHECK" && data.result === "FAIL");
        if (data.kind === "CHECK" && before.incidentId && !detection) {
          if (
            await tx.hsaGasEvent.count({
              where: { incidentId: before.incidentId, id: { not: id } },
            })
          )
            throw new Error(
              "Esta fuga tem reparações/verificações associadas. Não é possível retirar a deteção sem corrigir esses registos.",
            );
          incidentId = null;
        }
        if (detection && !incidentId)
          incidentId = (
            await tx.hsaIncident.create({
              data: {
                circuitId,
                detectedAt: data.occurredAt,
                description: data.description,
              },
            })
          ).id;
        const after = await tx.hsaGasEvent.update({
          where: { id },
          data: { ...data, incidentId },
        });
        if (incidentId) {
          const events = await tx.hsaGasEvent.findMany({
            where: { incidentId, voidedAt: null },
          });
          const state = replayGasIncident(events);
          await tx.hsaIncident.update({
            where: { id: incidentId },
            data: state,
          });
        }
        if (before.incidentId && !incidentId)
          await tx.hsaIncident.delete({ where: { id: before.incidentId } });
        if (data.kind === "DETECTOR") {
          const latest = await tx.hsaGasEvent.findFirst({
            where: {
              circuitId,
              kind: "DETECTOR",
              result: "PASS",
              voidedAt: null,
            },
            orderBy: { occurredAt: "desc" },
          });
          await tx.hsaCircuit.update({
            where: { id: circuitId },
            data: { detectorTestAt: latest?.occurredAt || null },
          });
        }
        await tx.hsaAudit.create({
          data: {
            actorId: actor,
            entity: "gas-event",
            entityId: id,
            action: "UPDATE",
            reason,
            data: JSON.parse(JSON.stringify({ before, after })),
          },
        });
      });
    },
    true,
  );
}
export async function saveGasOpening(f: FormData) {
  await change(f, async (actor) => {
    const circuitId = required(f, "circuitId"),
      year = Number(text(f, "year")),
      kg = num(f, "kg")!,
      source = required(f, "source"),
      db = getPrisma();
    if (
      !Number.isInteger(year) ||
      year < 2020 ||
      year > new Date().getFullYear()
    )
      throw new Error("Ano inválido.");
    await db.$transaction(async (tx) => {
      if (
        !(await tx.hsaCircuit.findFirst({
          where: {
            id: circuitId,
            profile: { equipmentId: required(f, "equipmentId") },
          },
        }))
      )
        throw new Error("Circuito não encontrado.");
      const old = await tx.hsaGasOpening.findUnique({
        where: { circuitId_year: { circuitId, year } },
      });
      await tx.hsaGasOpening.upsert({
        where: { circuitId_year: { circuitId, year } },
        create: { circuitId, year, kg, source },
        update: { kg, source },
      });
      await tx.hsaAudit.create({
        data: {
          actorId: actor,
          entity: "gas-opening",
          entityId: circuitId,
          action: "UPDATE",
          data: JSON.parse(JSON.stringify({ before: old, year, kg, source })),
        },
      });
    });
  });
}
export async function saveHsaChemical(f: FormData) {
  await change(f, async (actor) => {
    const db = getPrisma(),
      id = text(f, "id"),
      categories = text(f, "categories")
        .split(/[;,\s]+/)
        .filter(Boolean);
    if (
      categories.some(
        (x) =>
          ![
            "H1",
            "H2",
            "H3",
            "P1a",
            "P1b",
            "P2",
            "P3a",
            "P3b",
            "P4",
            "P5a",
            "P5b",
            "P5c",
            "P6a",
            "P6b",
            "P7",
            "P8",
            "E1",
            "E2",
            "O1",
            "O2",
            "O3",
          ].includes(x),
      )
    )
      throw new Error("Categorias Seveso inválidas.");
    const data = {
      name: required(f, "name"),
      consumableId: text(f, "consumableId") || null,
      reference: text(f, "reference"),
      fdsDate: date(f, "fdsDate", true),
      fdsUrl: url(f, "fdsUrl"),
      hazards: text(f, "hazards"),
      pictograms: text(f, "pictograms"),
      ler: text(f, "ler"),
      densityKgL: num(f, "densityKgL", true),
      maximumKg: num(f, "maximumKg", true),
      designated: text(f, "designated"),
      categories: categories.join("; "),
      physicalState: text(f, "physicalState"),
      storage: text(f, "storage"),
      verified: flag(f, "verified"),
      notes: text(f, "notes"),
    };
    if (data.verified && (!data.fdsDate || !data.fdsUrl || !data.physicalState))
      throw new Error("Indica a FDS e o estado físico antes de validar.");
    await db.$transaction(async (tx) => {
      if (
        data.consumableId &&
        !(await tx.consumable.findFirst({
          where: { id: data.consumableId, productType: { in: chemicalTypes } },
          select: { id: true },
        }))
      )
        throw new Error("Seleciona um produto químico do inventário.");
      const before = id
        ? await tx.hsaChemical.findUnique({ where: { id } })
        : null;
      if (id && !before) throw new Error("Produto não encontrado.");
      const chemical = id
        ? await tx.hsaChemical.update({ where: { id }, data })
        : await tx.hsaChemical.create({ data });
      await tx.hsaAudit.create({
        data: {
          actorId: actor,
          entity: "chemical",
          entityId: chemical.id,
          action: id ? "UPDATE" : "CREATE",
          data: JSON.parse(JSON.stringify({ before, after: chemical })),
        },
      });
    });
  });
}
export async function saveConsumption(f: FormData) {
  await change(f, async (actor) => {
    const resource = required(f, "resource"),
      month = required(f, "month"),
      quantity = num(f, "quantity")!,
      cost = num(f, "cost", true);
    const units: Record<string, string> = {
      WATER: "m3",
      ELECTRICITY: "kWh",
      GASOLINE: "L",
      DIESEL: "L",
      VEHICLE_ELECTRICITY: "kWh",
    };
    if (
      !units[resource] ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      month >
        new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon" })
          .format(new Date())
          .slice(0, 7)
    )
      throw new Error("Recurso ou mês inválido.");
    const db = getPrisma(),
      data = {
        quantity,
        cost,
        unit: units[resource],
        invoice: text(f, "invoice"),
        notes: text(f, "notes"),
      };
    await db.$transaction(async (tx) => {
      const old = await tx.hsaConsumption.findUnique({
        where: { resource_month: { resource, month } },
      });
      const record = await tx.hsaConsumption.upsert({
        where: { resource_month: { resource, month } },
        create: { resource, month, ...data },
        update: data,
      });
      await tx.hsaAudit.create({
        data: {
          actorId: actor,
          entity: "consumption",
          entityId: record.id,
          action: "UPDATE",
          data: JSON.parse(JSON.stringify({ before: old, after: record })),
        },
      });
    });
  });
}
export async function importHsaChemicals(f: FormData) {
  await change(f, async (actor) => {
    if (!flag(f, "confirmImport"))
      throw new Error("Confirma a importação dos produtos como rascunhos.");
    const file = f.get("file");
    if (
      !(file instanceof File) ||
      !file.name.toLowerCase().endsWith(".xlsx") ||
      file.size > 4_000_000
    )
      throw new Error("Escolhe uma matriz XLSX até 4 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    openHsaWorkbook(bytes);
    const wb = XLSX.read(bytes, { type: "array", cellDates: true }),
      sheet =
        wb.Sheets[
          wb.SheetNames.find((s) => s.toLowerCase() === "quimicos") || ""
        ];
    if (!sheet) throw new Error("Não existe a folha quimicos na matriz.");
    const recent = String(sheet.B7?.v || "")
        .toLowerCase()
        .includes("refer"),
      start = recent ? 8 : 7,
      end = Math.min(
        XLSX.utils.decode_range(sheet["!ref"] || "A1:A1").e.r + 1,
        1000,
      );
    const db = getPrisma();
    let imported = 0;
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"hsa-matrix-import"}))`;
        for (let r = start; r <= end; r++) {
          const name = String(sheet[`A${r}`]?.v || "").trim();
          if (!name || name.length > 500) continue;
          if (
            await tx.hsaChemical.findFirst({
              where: { name: { equals: name, mode: "insensitive" } },
              select: { id: true },
            })
          )
            continue;
          const linked = await tx.consumable.findFirst({
            where: {
              name: { equals: name, mode: "insensitive" },
              productType: { in: chemicalTypes },
            },
            select: { id: true },
          });
          const date = sheet[`${recent ? "C" : "E"}${r}`]?.v;
          const c = await tx.hsaChemical.create({
            data: {
              name,
              consumableId: linked?.id,
              reference: String(sheet[`${recent ? "B" : "C"}${r}`]?.v || ""),
              fdsDate:
                date instanceof Date && !Number.isNaN(date.valueOf())
                  ? date
                  : null,
              hazards: recent ? String(sheet[`L${r}`]?.v || "") : "",
              ler: String(sheet[`${recent ? "R" : "M"}${r}`]?.v || ""),
              notes: `Importado de ${file.name}, linha ${r}. Quantidades da matriz não importadas como máximos. Validar FDS e classificação.`,
            },
          });
          await tx.hsaAudit.create({
            data: {
              actorId: actor,
              entity: "chemical",
              entityId: c.id,
              action: "IMPORT",
              data: { fileName: file.name, row: r },
            },
          });
          imported++;
        }
      },
      { timeout: 60000 },
    );
    if (!imported)
      throw new Error(
        "Não havia produtos novos para importar; os existentes foram conservados.",
      );
  });
}
