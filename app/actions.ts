"use server";

import { isQualityRole } from "@/lib/quality-roles";
import { isCommunicationOnlyRole } from "@/lib/communication-tickets";


import { decrementStock } from "@/lib/consume-stock";
import { toStockQuantity } from "@/lib/stock-units";
import { parseProductType } from "@/lib/product-types";
import { sendTelegramMessage } from "@/lib/telegram";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { ChecklistResponseStatus, Dl50Answer, Dl50AssessmentStatus, DocumentType, EquipmentStatus, ExpenseStatus, InterventionKind, MaintenanceScheduleStatus, MaintenanceType, Prisma, SGQStatus, TaskFrequency, TaskStatus, UserRole, VehicleFuel, VehicleServiceType } from "@prisma/client";
import { createSession, destroySession, hashPassword, requireCanAdmin, requireCanManage, requireCanSgq, requireInventoryWrite, requireCanWrite, requireUser, verifyPassword } from "@/lib/auth";
import { absoluteUrl, isDeliverableEmail } from "@/lib/email-alerts";
import { sendGmail } from "@/lib/gmail";
import { importGoogleDriveEnvironmentalReports } from "@/lib/environmental-google-drive";
import { importEnvironmentalWorkbook, saveEnvironmentalImport } from "@/lib/environmental-import";
import { importMicrosoftEnvironmentalReports } from "@/lib/environmental-microsoft-drive";
import type { ParsedEnvironmentalReading } from "@/lib/environmental-workbook";
import { parseLisbonDateTimeInput } from "@/lib/lisbon-time";
import { getPrisma } from "@/lib/prisma";
import { employeeHome } from "@/lib/employee-day";
import { assignedTaskPlanHref } from "@/lib/daily-plan";
import { sendPushNotifications } from "@/lib/push-notifications";

type PushSubscriptionPayload = {
  endpoint?: string | null;
  keys?: {
    p256dh?: string | null;
    auth?: string | null;
  } | null;
  userAgent?: string | null;
};

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(formData: FormData, key: string) {
  const value = text(formData, key);
  return value.length > 0 ? value : null;
}

function normalizedIdentifier(formData: FormData, key: string) {
  const value = optionalText(formData, key);
  return value ? value.toUpperCase() : null;
}

function normalizedCodification(formData: FormData, key: string) {
  const value = optionalText(formData, key);
  return value ? value.replace(/^#+\s*/, "").toUpperCase() : null;
}

function redirectWithError(path: string, message: string): never {
  redirect(`${path}?erro=${encodeURIComponent(message)}`);
}

function isUniqueConstraintError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "P2002";
}

async function ensureUniqueEquipmentCode(
  prisma: ReturnType<typeof getPrisma>,
  code: string | null,
  currentId: string | null,
  returnPath: string,
) {
  if (!code) return;

  const duplicate = await prisma.equipment.findFirst({
    where: {
      code,
      ...(currentId ? { id: { not: currentId } } : {}),
    },
    select: { id: true, name: true, status: true },
  });

  if (duplicate) {
    redirectWithError(
      returnPath,
      `Código interno já registado no equipamento "${duplicate.name}". O código não pode ser duplicado, mesmo que o equipamento esteja inativo.`,
    );
  }
}

async function ensureUniqueVehicleIdentifiers(
  prisma: ReturnType<typeof getPrisma>,
  identifiers: { code: string | null; plate: string },
  currentId: string | null,
  returnPath: string,
) {
  if (identifiers.code) {
    const duplicateCode = await prisma.vehicle.findFirst({
      where: {
        code: identifiers.code,
        ...(currentId ? { id: { not: currentId } } : {}),
      },
      select: { brand: true, model: true, plate: true },
    });

    if (duplicateCode) {
      redirectWithError(
        returnPath,
        `Código de viatura já registado em "${duplicateCode.brand} ${duplicateCode.model} - ${duplicateCode.plate}".`,
      );
    }
  }

  const duplicatePlate = await prisma.vehicle.findFirst({
    where: {
      plate: identifiers.plate,
      ...(currentId ? { id: { not: currentId } } : {}),
    },
    select: { brand: true, model: true, plate: true },
  });

  if (duplicatePlate) {
    redirectWithError(
      returnPath,
      `Matrícula já registada em "${duplicatePlate.brand} ${duplicatePlate.model} - ${duplicatePlate.plate}".`,
    );
  }
}

function loginName(formData: FormData) {
  return (text(formData, "username") || text(formData, "email")).toLowerCase().replace(/\s+/g, ".");
}

function decimal(formData: FormData, key: string) {
  return decimalString(text(formData, key), key === "currentStock" ? 8 : 2);
}

function decimalString(rawValue: string, precision = 2) {
  if (!rawValue) {
    return "0";
  }

  const value = rawValue.replace(/\s/g, "").replace(/[^\d,.-]/g, "");
  const lastComma = value.lastIndexOf(",");
  const lastDot = value.lastIndexOf(".");
  const decimalSeparator = lastComma > lastDot ? "," : lastDot > -1 ? "." : "";
  const negative = value.startsWith("-");
  const unsigned = value.replace(/-/g, "");
  const normalized = decimalSeparator
    ? `${unsigned.slice(0, unsigned.lastIndexOf(decimalSeparator)).replace(/[,.]/g, "")}.${unsigned.slice(unsigned.lastIndexOf(decimalSeparator) + 1).replace(/[,.]/g, "")}`
    : unsigned.replace(/[,.]/g, "");
  const parsed = Number(`${negative ? "-" : ""}${normalized}`);

  return Number.isFinite(parsed) ? parsed.toFixed(precision) : "0";
}

export async function updateModuleCodification(formData: FormData) {
  await requireCanSgq();

  const moduleKey = text(formData, "moduleKey");
  const code = normalizedCodification(formData, "code");
  const returnPath = text(formData, "returnPath") || "/";
  const safeReturnPath = returnPath.startsWith("/") ? returnPath : "/";

  if (!moduleKey) {
    redirect(safeReturnPath);
  }

  const prisma = getPrisma();
  await prisma.moduleCodification.upsert({
    where: { moduleKey },
    create: { moduleKey, code },
    update: { code },
  });

  revalidatePath(safeReturnPath.split("?")[0] || "/");
  redirect(safeReturnPath);
}

function decimalNumber(rawValue: string) {
  return Number(decimalString(rawValue));
}

function isDatabaseSizeLimitError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("project size limit") || message.includes("53100") || message.includes("could not extend file");
}

function intValue(formData: FormData, key: string) {
  const value = Number.parseInt(text(formData, key), 10);
  return Number.isFinite(value) ? value : 0;
}

function optionalDate(formData: FormData, key: string) {
  const value = text(formData, key);
  return value.length > 0 ? new Date(value) : null;
}

function dateWithTime(formData: FormData, dateKey: string, timeKey: string) {
  const dateValue = text(formData, dateKey);
  const timeValue = text(formData, timeKey);
  if (!dateValue) return null;
  return parseLisbonDateTimeInput(`${dateValue}T${timeValue || "00:00"}`);
}

function enumValue<T extends string>(formData: FormData, key: string, allowed: readonly T[], fallback: T) {
  const value = text(formData, key);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function csvRows(content: string) {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];

  const split = (line: string) => line.split(";").map((cell) => cell.trim().replace(/^"|"$/g, ""));
  const headers = split(lines[0]);

  return lines.slice(1).map((line) => {
    const values = split(line);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  });
}

async function uploadedText(formData: FormData, key: string) {
  const file = formData.get(key);
  if (!(file instanceof File) || file.size === 0) return "";
  return file.text();
}

const expenseStatuses = ["PENDING", "PAID", "CANCELED"] as const satisfies readonly ExpenseStatus[];

const taskFrequencies = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "EVERY_TWO_MONTHS",
  "QUARTERLY",
  "FOUR_MONTHLY",
  "SEMIANNUAL",
  "ANNUAL",
  "BIENNIAL",
  "FIVE_YEAR",
] as const satisfies readonly TaskFrequency[];

const monthIntervals: Record<TaskFrequency, number> = {
  DAILY: 0,
  WEEKLY: 0,
  MONTHLY: 1,
  EVERY_TWO_MONTHS: 2,
  QUARTERLY: 3,
  FOUR_MONTHLY: 4,
  SEMIANNUAL: 6,
  ANNUAL: 12,
  BIENNIAL: 24,
  FIVE_YEAR: 60,
};
const taskStatuses = ["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELED"] as const satisfies readonly TaskStatus[];
const equipmentStatuses = ["ACTIVE", "INACTIVE", "MAINTENANCE", "DISCARDED"] as const satisfies readonly EquipmentStatus[];
const documentTypes = ["INVOICE", "WARRANTY", "MANUAL", "CERTIFICATE", "CONTRACT", "DL50_ASSESSMENT", "OTHER"] as const satisfies readonly DocumentType[];
const userRoles = ["ADMIN", "MANAGER", "SGQ", "HSA", "COMMUNICATION", "BASIC", "USER", "VIEWER", "TICKET"] as const satisfies readonly UserRole[];
const sgqStatuses = ["DRAFT", "ACTIVE", "ARCHIVED"] as const satisfies readonly SGQStatus[];
const maintenanceTypes = ["INTERNAL", "EXTERNAL"] as const satisfies readonly MaintenanceType[];
const interventionKinds = ["INSPECTION", "MAINTENANCE"] as const satisfies readonly InterventionKind[];
const checklistResponseStatuses = ["OK", "NOT_OK", "NA"] as const satisfies readonly ChecklistResponseStatus[];
const maintenanceScheduleStatuses = ["SCHEDULED", "DONE", "CANCELED"] as const satisfies readonly MaintenanceScheduleStatus[];
const vehicleFuels = ["GASOLINE", "DIESEL", "HYBRID", "ELECTRIC", "LPG", "OTHER"] as const satisfies readonly VehicleFuel[];
const vehicleServiceTypes = ["MAINTENANCE", "REVISION", "INSPECTION", "COST"] as const satisfies readonly VehicleServiceType[];
const ticketPriorities = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
const dl50Answers = ["YES", "NO", "NA"] as const satisfies readonly Dl50Answer[];
const dl50SummaryStatuses = ["DRAFT", "CONFORM", "NEEDS_ACTION"] as const satisfies readonly Dl50AssessmentStatus[];
const dl50AnswerFields = [
  "ceMark",
  "manufacturerManual",
  "conformityDeclaration",
  "riskAssessment",
  "suitableForUse",
  "maintenancePlan",
  "maintenanceRecords",
  "instructionsAvailableAtWorkplace",
  "safetyDependsOnInstallation",
  "installationVerification",
  "inspectionAfterAssembly",
  "inspectionAfterExceptionalEvents",
  "subjectToRiskDeterioration",
  "needsPeriodicVerification",
  "periodicInspectionPlan",
  "stableAndResistant",
  "safeAccess",
  "adequateLighting",
  "warningDevices",
  "hasDangerZone",
  "hasMovingPartsRisk",
  "guardsAndProtectiveDevices",
  "hasIdentifiedControls",
  "controlSystemSafe",
  "voluntaryStart",
  "safeStop",
  "emergencyStopRequired",
  "emergencyStopAccessible",
  "energyFailureSafe",
  "residualEnergyControlled",
  "projectionRisk",
  "emissionRisk",
  "hotColdSurfaceRisk",
  "noiseVibrationControlled",
  "electricalRisk",
  "fireRisk",
  "explosionRisk",
  "energyIsolation",
  "safetySignage",
  "signageAndLabelsLegible",
  "operatorsInformed",
  "ppeDefined",
  "ergonomicConditions",
  "usedAccordingToManufacturer",
] as const;
const dl50ArticleFields = [
  "article1Notes",
  "article2Notes",
  "article3Notes",
  "article4Notes",
  "article5Notes",
  "article6Notes",
  "article7Notes",
  "article8Notes",
  "article9Notes",
  "article10Notes",
  "article11Notes",
  "article12Notes",
  "article13Notes",
  "article14Notes",
  "article15Notes",
  "article16Notes",
  "article17Notes",
  "article18Notes",
  "article19Notes",
  "article20Notes",
  "article21Notes",
  "article22Notes",
  "article23Notes",
  "article24Notes",
  "article25Notes",
  "article26Notes",
  "article27Notes",
  "article28Notes",
  "article29Notes",
  "article30Notes",
  "article31Notes",
  "article32Notes",
  "article33Notes",
  "article34Notes",
  "article35Notes",
  "article36Notes",
  "article37Notes",
  "article38Notes",
  "article39Notes",
  "article40Notes",
  "article41Notes",
  "article42Notes",
  "article43Notes",
  "article44Notes",
  "article45Notes",
] as const;

type Dl50Payload = {
  [key in (typeof dl50AnswerFields)[number]]?: Dl50Answer | null;
} & {
  [key in (typeof dl50ArticleFields)[number]]?: string | null;
};

function dl50Answer(formData: FormData, key: (typeof dl50AnswerFields)[number]) {
  const value = text(formData, key);
  return dl50Answers.includes(value as Dl50Answer) ? (value as Dl50Answer) : null;
}

function dl50PayloadFromForm(formData: FormData): Dl50Payload {
  return {
    ...Object.fromEntries(dl50AnswerFields.map((field) => [field, dl50Answer(formData, field)])),
    ...Object.fromEntries(dl50ArticleFields.map((field) => [field, optionalText(formData, field)])),
  } as Dl50Payload;
}

function dl50PayloadFromTemplate(template: Dl50Payload): Dl50Payload {
  return {
    ...Object.fromEntries(dl50AnswerFields.map((field) => [field, template[field] ?? null])),
    ...Object.fromEntries(dl50ArticleFields.map((field) => [field, template[field] ?? null])),
  } as Dl50Payload;
}

function generateDl50ConclusionFromPayload(payload: Dl50Payload): { conclusion: string; status: Dl50AssessmentStatus } {
  const criticalNoFields: (typeof dl50AnswerFields)[number][] = [
    "ceMark",
    "manufacturerManual",
    "conformityDeclaration",
    "riskAssessment",
    "suitableForUse",
    "maintenancePlan",
    "maintenanceRecords",
    "instructionsAvailableAtWorkplace",
    "installationVerification",
    "inspectionAfterAssembly",
    "inspectionAfterExceptionalEvents",
    "periodicInspectionPlan",
    "stableAndResistant",
    "safeAccess",
    "adequateLighting",
    "warningDevices",
    "guardsAndProtectiveDevices",
    "hasIdentifiedControls",
    "controlSystemSafe",
    "voluntaryStart",
    "safeStop",
    "emergencyStopAccessible",
    "energyFailureSafe",
    "energyIsolation",
    "residualEnergyControlled",
    "operatorsInformed",
    "safetySignage",
    "signageAndLabelsLegible",
    "ppeDefined",
    "ergonomicConditions",
    "usedAccordingToManufacturer",
  ];
  const uncontrolledRiskFields: (typeof dl50AnswerFields)[number][] = [
    "safetyDependsOnInstallation",
    "subjectToRiskDeterioration",
    "needsPeriodicVerification",
    "hasDangerZone",
    "hasMovingPartsRisk",
    "projectionRisk",
    "emissionRisk",
    "hotColdSurfaceRisk",
    "electricalRisk",
    "fireRisk",
    "explosionRisk",
  ];
  const hasCriticalNegative = criticalNoFields.some((field) => payload[field] === "NO");
  const hasRelevantRisk = uncontrolledRiskFields.some((field) => payload[field] === "YES");
  const hasRequiredBase =
    payload.riskAssessment === "YES" &&
    payload.suitableForUse === "YES" &&
    payload.maintenancePlan === "YES" &&
    payload.operatorsInformed === "YES" &&
    payload.usedAccordingToManufacturer === "YES" &&
    payload.safetyDependsOnInstallation !== "YES" &&
    payload.subjectToRiskDeterioration !== "YES" &&
    payload.needsPeriodicVerification !== "YES";

  if (hasRequiredBase && !hasCriticalNegative && !hasRelevantRisk) {
    return {
      conclusion:
        "O equipamento cumpre os requisitos aplicáveis do Decreto-Lei n.º 50/2005, não se identificando necessidade de verificações periódicas específicas ao abrigo do artigo 6.º, sem prejuízo da manutenção preventiva, utilização segura e avaliação contínua dos riscos.",
      status: "CONFORM",
    };
  }

  return {
    conclusion:
      "O equipamento apresenta pontos que requerem análise complementar ou implementação de medidas corretivas antes de ser considerado conforme.",
    status: "NEEDS_ACTION",
  };
}

async function nextDl50Version(prisma: ReturnType<typeof getPrisma>, equipmentId: string) {
  const latest = await prisma.equipmentDl50Assessment.aggregate({
    where: { equipmentId },
    _max: { version: true },
  });
  return (latest._max.version ?? 0) + 1;
}

async function createDl50AssessmentDocument(
  prisma: ReturnType<typeof getPrisma>,
  assessment: { id: string; equipmentId: string; version: number; conclusion: string },
  uploadedById?: string | null,
) {
  const equipment = await prisma.equipment.findUnique({
    where: { id: assessment.equipmentId },
    select: { name: true, code: true },
  });
  if (!equipment) return null;

  const title = `Avaliação de Conformidade DL 50/2005 - ${equipment.name} - v${assessment.version}`;
  const document = await prisma.document.create({
    data: {
      title,
      type: "DL50_ASSESSMENT",
      fileName: `${equipment.code ?? equipment.name}-DL50-v${assessment.version}`,
      notes: assessment.conclusion,
      equipmentId: assessment.equipmentId,
      uploadedById,
    },
  });

  await prisma.equipmentDl50Assessment.update({
    where: { id: assessment.id },
    data: { documentId: document.id },
  });

  return document;
}

const temporaryPassword = "Manutencao-Temporaria1!";

export async function resetUserPassword(formData: FormData) {
  const admin = await requireCanAdmin();
  const id = text(formData, "id");
  if (!id) redirect("/acessos?erro=Seleciona%20um%20utilizador.");
  if (id === admin.id) redirect("/acessos?erro=" + encodeURIComponent("Não podes repor a tua própria palavra-passe neste menu. Usa outro administrador para repor o teu acesso."));
  try {
  await getPrisma().$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { password: hashPassword(temporaryPassword), pin: null, mustChangePassword: true } });
    await tx.session.deleteMany({ where: { userId: id } });
  });
  } catch (error) {
    console.error("Falha ao repor palavra-passe", error);
    redirect("/acessos?erro=" + encodeURIComponent("Não foi possível repor a palavra-passe. Tenta novamente."));
  }
  revalidatePath("/acessos");
  redirect("/acessos?sucesso=reset");
}

export async function setOwnPassword(formData: FormData) {
  const { getCurrentUser } = await import("@/lib/auth");
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.mustChangePassword) redirect("/");
  const password = String(formData.get("password") ?? "");
  if (password.length < 10 || password.length > 128 || password !== formData.get("confirmation") || verifyPassword(password, user.password)) redirect("/alterar-password?erro=validacao");
  await getPrisma().$transaction(async (tx) => {
    const updated = await tx.user.updateMany({ where: { id: user.id, password: user.password, mustChangePassword: true }, data: { password: hashPassword(password), pin: null, mustChangePassword: false } });
    if (updated.count !== 1) throw new Error("O acesso foi alterado. Inicia sessão novamente.");
    await tx.session.deleteMany({ where: { userId: user.id } });
  });
  await createSession(user.id);
  redirect(employeeHome(user.role, user.productionCoordinator));
}

export async function loginUser(formData: FormData) {
  const prisma = getPrisma();
  const credential = (text(formData, "credential") || text(formData, "email")).toLowerCase();
  const password = text(formData, "password");

  if (!credential || !password) {
    redirect("/login?erro=credenciais");
  }

  const users = await prisma.user.findMany({
    where: {
      active: true,
      OR: [{ email: { equals: credential, mode: "insensitive" } }, { username: { equals: credential, mode: "insensitive" } }],
    },
    orderBy: { createdAt: "asc" },
  });
  // Never pick between accounts that share a case-insensitive identifier.
  if (users.length !== 1) {
    redirect("/login?erro=credenciais");
  }
  const user = users[0];

  if (user.role === "TICKET") {
    if (!verifyPassword(password, user.password) && !verifyPassword(password, user.pin)) {
      redirect("/login?erro=credenciais");
    }
  } else if (!user.password && users.length === 1) {
    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashPassword(password) },
    });
  } else if (!verifyPassword(password, user.password)) {
    redirect("/login?erro=credenciais");
  }

  await createSession(user.id);
  redirect(user.mustChangePassword ? "/alterar-password" : employeeHome(user.role, user.productionCoordinator));
}

export async function logoutUser() {
  await destroySession();
  redirect("/login");
}

async function getSystemUserId() {
  const prisma = getPrisma();
  const existingUser = await prisma.user.findFirst({
    where: { email: "sistema@casa.local" },
    select: { id: true },
  });

  if (existingUser) {
    return existingUser.id;
  }

  const user = await prisma.user.create({
    data: {
      name: "Sistema",
      email: "sistema@casa.local",
      role: "ADMIN",
    },
  });

  return user.id;
}

export async function createExpense(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");
  const vehicleId = optionalText(formData, "vehicleId");
  const invoiceUrl = optionalText(formData, "invoiceUrl");
  const invoiceName = optionalText(formData, "invoiceName");

  const expense = await prisma.expense.create({
    data: {
      title: text(formData, "title"),
      category: text(formData, "category") || "Geral",
      supplier: optionalText(formData, "supplier"),
      amount: decimal(formData, "amount"),
      date: optionalDate(formData, "date") ?? new Date(),
      status: enumValue(formData, "status", expenseStatuses, "PAID"),
      notes: optionalText(formData, "notes"),
      equipmentId,
      vehicleId,
    },
  });

  if (invoiceUrl) {
    await prisma.document.create({
      data: {
        title: invoiceName || `Fatura - ${expense.title}`,
        type: "INVOICE",
        fileUrl: invoiceUrl,
        fileName: invoiceName,
        notes: "Documento associado a despesa.",
        expenseId: expense.id,
        equipmentId,
        vehicleId,
      },
    });
  }

  revalidatePath("/");
  revalidatePath("/despesas");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  if (vehicleId) revalidatePath(`/frota/${vehicleId}`);
  revalidatePath("/frota");
}

export async function updateExpense(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = optionalText(formData, "equipmentId");
  const vehicleId = optionalText(formData, "vehicleId");
  const invoiceUrl = optionalText(formData, "invoiceUrl");
  const invoiceName = optionalText(formData, "invoiceName");

  if (!id) {
    return;
  }

  await prisma.expense.update({
    where: { id },
    data: {
      title: text(formData, "title"),
      category: text(formData, "category") || "Geral",
      supplier: optionalText(formData, "supplier"),
      amount: decimal(formData, "amount"),
      date: optionalDate(formData, "date") ?? new Date(),
      status: enumValue(formData, "status", expenseStatuses, "PAID"),
      notes: optionalText(formData, "notes"),
      equipmentId,
      vehicleId,
    },
  });

  if (invoiceUrl) {
    const existingInvoice = await prisma.document.findFirst({
      where: { expenseId: id, type: "INVOICE" },
      select: { id: true },
    });

    if (existingInvoice) {
      await prisma.document.update({
        where: { id: existingInvoice.id },
        data: {
          title: invoiceName || "Fatura",
          fileUrl: invoiceUrl,
          fileName: invoiceName,
          equipmentId,
          vehicleId,
        },
      });
    } else {
      await prisma.document.create({
        data: {
          title: invoiceName || "Fatura",
          type: "INVOICE",
          fileUrl: invoiceUrl,
          fileName: invoiceName,
          notes: "Documento associado a despesa.",
          expenseId: id,
          equipmentId,
          vehicleId,
        },
      });
    }
  }

  revalidatePath("/");
  revalidatePath("/despesas");
  revalidatePath(`/despesas/${id}`);
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  if (vehicleId) revalidatePath(`/frota/${vehicleId}`);
  revalidatePath("/frota");
}

export async function deleteExpense(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) {
    return;
  }

  const expense = await prisma.expense.findUnique({
    where: { id },
    select: { equipmentId: true, vehicleId: true },
  });

  await prisma.expense.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/despesas");
  revalidatePath("/frota");
  if (expense?.equipmentId) revalidatePath(`/equipamentos/${expense.equipmentId}`);
  if (expense?.vehicleId) revalidatePath(`/frota/${expense.vehicleId}`);
  redirect("/despesas");
}

export async function createQuickEntry(formData: FormData) {
  await requireCanWrite();
  const type = text(formData, "entryType");
  const title = text(formData, "title") || text(formData, "supplier") || "Registo rápido";
  const costCenter = optionalText(formData, "costCenter");
  const notes = [optionalText(formData, "notes"), costCenter ? `Centro de custo: ${costCenter}` : null].filter(Boolean).join("\n");

  if (type === "MAINTENANCE") {
    await createMaintenanceLog(formData);
    return;
  }

  if (type === "STOCK") {
    await createConsumable(formData);
    return;
  }

  if (type === "CALIBRATION") {
    await createCalibrationLog(formData);
    return;
  }

  const prisma = getPrisma();
  await prisma.expense.create({
    data: {
      title,
      category: text(formData, "category") || "Entrada rápida",
      supplier: optionalText(formData, "supplier"),
      amount: decimal(formData, "amount"),
      status: "PAID",
      notes: notes || null,
    },
  });

  revalidatePath("/");
  revalidatePath("/despesas");
}

export async function createMonthlyBill(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();

  await prisma.monthlyBill.create({
    data: {
      name: text(formData, "name"),
      category: text(formData, "category") || "Geral",
      amount: decimal(formData, "amount"),
      dueDay: intValue(formData, "dueDay") || 1,
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/contas");
}

export async function createBudget(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const month = intValue(formData, "month") || new Date().getMonth() + 1;
  const year = intValue(formData, "year") || new Date().getFullYear();
  const category = text(formData, "category") || "Geral";

  await prisma.budget.upsert({
    where: {
      year_month_category: {
        year,
        month,
        category,
      },
    },
    update: {
      planned: decimal(formData, "planned"),
      notes: optionalText(formData, "notes"),
    },
    create: {
      year,
      month,
      category,
      planned: decimal(formData, "planned"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/");
  revalidatePath("/contas");
}

export async function createTask(formData: FormData) {
  const prisma = getPrisma();
  const user = await requireCanWrite();
  const equipmentId = optionalText(formData, "equipmentId");
  const assignedUser = await findAssignableAlertUser(prisma, optionalText(formData, "assignedToId"));
  const isRecurring = text(formData, "isRecurring") === "true";
  const dueDate = dateWithTime(formData, "dueDate", "dueTime");

  const task = await prisma.task.create({
    data: {
      title: text(formData, "title"),
      description: optionalText(formData, "description"),
      frequency: isRecurring ? enumValue(formData, "frequency", taskFrequencies, "MONTHLY") : null,
      isRecurring,
      status: enumValue(formData, "status", taskStatuses, "PENDING"),
      startDate: dateWithTime(formData, "startDate", "startTime") ?? dueDate ?? new Date(),
      dueDate,
      dueTime: optionalText(formData, "dueTime"),
      nextDue: optionalDate(formData, "nextDue"),
      createdById: user.id,
      equipmentId,
      assignedToId: assignedUser?.id ?? null,
    },
    include: { equipment: { select: { name: true } } },
  });

  if (assignedUser) {
    await notifyAssignedUser(prisma, assignedUser, {
      title: "Tarefa atribuída",
      body: [task.title, task.equipment?.name].filter(Boolean).join(" - "),
      href: assignedTaskPlanHref(task),
      tag: `task-${task.id}-assigned`,
      label: "Notificacao push da atribuicao da tarefa",
    });
  }

  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/tarefas");
}

export async function updateTask(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const isRecurring = text(formData, "isRecurring") === "true";
  const dueDate = dateWithTime(formData, "dueDate", "dueTime");

  if (!id) return;

  const existingTask = await prisma.task.findUnique({
    where: { id },
    select: { assignedToId: true },
  });
  if (!existingTask) return;

  const assignedUser = await findAssignableAlertUser(prisma, optionalText(formData, "assignedToId"));
  const task = await prisma.task.update({
    where: { id },
    data: {
      title: text(formData, "title"),
      description: optionalText(formData, "description"),
      frequency: isRecurring ? enumValue(formData, "frequency", taskFrequencies, "MONTHLY") : null,
      isRecurring,
      status: enumValue(formData, "status", taskStatuses, "PENDING"),
      startDate: dateWithTime(formData, "startDate", "startTime") ?? dueDate ?? new Date(),
      dueDate,
      dueTime: optionalText(formData, "dueTime"),
      equipmentId: optionalText(formData, "equipmentId"),
      assignedToId: assignedUser?.id ?? null,
    },
    include: { equipment: { select: { name: true } } },
  });

  if (assignedUser && assignedUser.id !== existingTask.assignedToId) {
    await notifyAssignedUser(prisma, assignedUser, {
      title: "Tarefa atribuída",
      body: [task.title, task.equipment?.name].filter(Boolean).join(" - "),
      href: assignedTaskPlanHref(task),
      tag: `task-${task.id}-assigned`,
      label: "Notificacao push da atribuicao da tarefa",
    });
  }

  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/tarefas");
}

export async function deleteTask(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.task.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/tarefas");
}

export async function createEquipment(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const code = normalizedIdentifier(formData, "code");
  await ensureUniqueEquipmentCode(prisma, code, null, "/equipamentos");

  const plans = [
    interventionPlanFromForm(formData, "inspectionInternal", "INSPECTION", "INTERNAL"),
    interventionPlanFromForm(formData, "inspectionExternal", "INSPECTION", "EXTERNAL"),
    interventionPlanFromForm(formData, "maintenanceInternal", "MAINTENANCE", "INTERNAL"),
    interventionPlanFromForm(formData, "maintenanceExternal", "MAINTENANCE", "EXTERNAL"),
  ].filter((plan) => plan !== null);

  try {
    await prisma.equipment.create({
      data: {
        name: text(formData, "name"),
        code,
        category: text(formData, "category") || "Geral",
        brand: optionalText(formData, "brand"),
        model: optionalText(formData, "model"),
        serialNumber: optionalText(formData, "serialNumber"),
        supplier: optionalText(formData, "supplier"),
        location: optionalText(formData, "location"),
        responsibleDepartment: optionalText(formData, "responsibleDepartment"),
        isMeasurementMonitoring: text(formData, "isMeasurementMonitoring") === "true",
        regulatoryRequirements: text(formData, "regulatoryRequirements") === "true",
        regulatoryDetails: optionalText(formData, "regulatoryDetails"),
        requiresDl50: text(formData, "requiresDl50") === "true",
        parentEquipmentId: optionalText(formData, "parentEquipmentId"),
        equipmentTypeId: optionalText(formData, "equipmentTypeId"),
        purchaseDate: optionalDate(formData, "purchaseDate"),
        warrantyUntil: optionalDate(formData, "warrantyUntil"),
        status: enumValue(formData, "status", equipmentStatuses, "ACTIVE"),
        notes: optionalText(formData, "notes"),
        ...(plans.length > 0 ? { interventionPlans: { create: plans } } : {}),
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      redirectWithError("/equipamentos", "Código interno já registado. O código não pode ser duplicado.");
    }
    throw error;
  }

  revalidatePath("/");
  revalidatePath("/equipamentos");
  revalidatePath("/manutencao");
  revalidatePath("/calibracao");
}

export async function updateEquipmentBasics(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");

  if (!equipmentId) {
    return;
  }

  const code = normalizedIdentifier(formData, "code");
  await ensureUniqueEquipmentCode(prisma, code, equipmentId, `/equipamentos/${equipmentId}`);

  try {
    await prisma.equipment.update({
      where: { id: equipmentId },
      data: {
        name: text(formData, "name"),
        code,
        category: text(formData, "category") || "Geral",
        brand: optionalText(formData, "brand"),
        model: optionalText(formData, "model"),
        serialNumber: optionalText(formData, "serialNumber"),
        supplier: optionalText(formData, "supplier"),
        location: optionalText(formData, "location"),
        responsibleDepartment: optionalText(formData, "responsibleDepartment"),
        regulatoryRequirements: text(formData, "regulatoryRequirements") === "true",
        regulatoryDetails: optionalText(formData, "regulatoryDetails"),
        requiresDl50: text(formData, "requiresDl50") === "true",
        isMeasurementMonitoring: text(formData, "isMeasurementMonitoring") === "true",
        parentEquipmentId: optionalText(formData, "parentEquipmentId") === equipmentId ? null : optionalText(formData, "parentEquipmentId"),
        equipmentTypeId: optionalText(formData, "equipmentTypeId"),
        purchaseDate: optionalDate(formData, "purchaseDate"),
        warrantyUntil: optionalDate(formData, "warrantyUntil"),
        status: enumValue(formData, "status", equipmentStatuses, "ACTIVE"),
        notes: optionalText(formData, "notes"),
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      redirectWithError(`/equipamentos/${equipmentId}`, "Código interno já registado. O código não pode ser duplicado.");
    }
    throw error;
  }

  revalidatePath("/equipamentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}`);
}

export async function generateDl50Conclusion(formData: FormData) {
  await requireCanSgq();
  return generateDl50ConclusionFromPayload(dl50PayloadFromForm(formData));
}

export async function createDl50Assessment(formData: FormData) {
  const user = await requireCanSgq();
  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");
  if (!equipmentId) return;

  const payload = dl50PayloadFromForm(formData);
  const generated = generateDl50ConclusionFromPayload(payload);
  const version = await nextDl50Version(prisma, equipmentId);

  const assessment = await prisma.equipmentDl50Assessment.create({
    data: {
      equipmentId,
      version,
      ...payload,
      conclusion: generated.conclusion,
      status: generated.status,
      createdById: user.id,
    },
  });

  await createDl50AssessmentDocument(prisma, assessment, user.id);

  revalidatePath("/documentos");
  revalidatePath("/equipamentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
  redirect(`/equipamentos/${equipmentId}`);
}

export async function updateDl50Assessment(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");
  if (!id || !equipmentId) return;

  const payload = dl50PayloadFromForm(formData);
  const generated = generateDl50ConclusionFromPayload(payload);
  await prisma.$transaction(async (tx) => {
    const assessment = await tx.equipmentDl50Assessment.update({
      where: { id },
      data: {
        ...payload,
        conclusion: generated.conclusion,
        status: generated.status,
      },
    });

    if (assessment.documentId) {
      await tx.document.update({
        where: { id: assessment.documentId },
        data: { notes: generated.conclusion },
      });
    }
  });

  revalidatePath("/documentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
  redirect(`/equipamentos/${equipmentId}`);
}

export async function archiveDl50Assessment(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");
  if (!id || !equipmentId) return;

  await prisma.equipmentDl50Assessment.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });

  revalidatePath(`/equipamentos/${equipmentId}`);
  redirect(`/equipamentos/${equipmentId}`);
}

export async function attachDl50AssessmentToDocuments(formData: FormData) {
  const user = await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");
  if (!id || !equipmentId) return;

  const assessment = await prisma.equipmentDl50Assessment.findUnique({
    where: { id },
    select: { id: true, equipmentId: true, version: true, conclusion: true, documentId: true },
  });
  if (!assessment || assessment.documentId) return;

  await createDl50AssessmentDocument(prisma, assessment, user.id);

  revalidatePath("/documentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function saveEquipmentDl50Summary(formData: FormData) {
  const user = await requireCanSgq();
  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");
  if (!equipmentId) return;

  const status = enumValue(formData, "status", dl50SummaryStatuses, "DRAFT");
  const conclusion =
    optionalText(formData, "conclusion") ??
    (status === "CONFORM"
      ? "Equipamento considerado conforme para DL50."
      : status === "NEEDS_ACTION"
        ? "Equipamento não conforme. Requer análise ou ação corretiva."
        : "Equipamento em avaliação DL50.");
  const generalComments = optionalText(formData, "generalComments");
  const actionComments = optionalText(formData, "actionComments");
  const evidenceComments = optionalText(formData, "evidenceComments");
  const documentUrl = optionalText(formData, "documentUrl");
  const documentTitle = optionalText(formData, "documentTitle");

  await prisma.$transaction(async (tx) => {
    const equipment = await tx.equipment.findUnique({
      where: { id: equipmentId },
      select: { id: true, name: true, code: true },
    });
    if (!equipment) return;

    await tx.equipment.update({
      where: { id: equipmentId },
      data: { requiresDl50: true },
    });

    const current = await tx.equipmentDl50Assessment.findFirst({
      where: { equipmentId, status: { not: "ARCHIVED" } },
      orderBy: { version: "desc" },
      select: { id: true, version: true, documentId: true },
    });
    const latestVersion = current
      ? null
      : await tx.equipmentDl50Assessment.aggregate({
          where: { equipmentId },
          _max: { version: true },
        });

    const assessment = current
      ? await tx.equipmentDl50Assessment.update({
          where: { id: current.id },
          data: {
            conclusion,
            status,
            article1Notes: generalComments,
            article2Notes: actionComments,
            article3Notes: evidenceComments,
          },
          select: { id: true, version: true, documentId: true },
        })
      : await tx.equipmentDl50Assessment.create({
          data: {
            equipmentId,
            version: (latestVersion?._max.version ?? 0) + 1,
            conclusion,
            status,
            article1Notes: generalComments,
            article2Notes: actionComments,
            article3Notes: evidenceComments,
            createdById: user.id,
          },
          select: { id: true, version: true, documentId: true },
        });

    if (documentUrl) {
      const title = documentTitle ?? `Documento DL50 - ${equipment.code ?? equipment.name}`;
      const notes = [
        conclusion,
        generalComments ? `Comentários: ${generalComments}` : null,
        actionComments ? `Ações / pendências: ${actionComments}` : null,
        evidenceComments ? `Notas do documento: ${evidenceComments}` : null,
      ].filter(Boolean).join("\n\n");

      if (assessment.documentId) {
        await tx.document.update({
          where: { id: assessment.documentId },
          data: {
            title,
            type: "DL50_ASSESSMENT",
            fileUrl: documentUrl,
            fileName: title,
            notes,
            equipmentId,
            uploadedById: user.id,
          },
        });
      } else {
        const document = await tx.document.create({
          data: {
            title,
            type: "DL50_ASSESSMENT",
            fileUrl: documentUrl,
            fileName: title,
            notes,
            equipmentId,
            uploadedById: user.id,
          },
          select: { id: true },
        });

        await tx.equipmentDl50Assessment.update({
          where: { id: assessment.id },
          data: { documentId: document.id },
        });
      }
    }
  });

  revalidatePath("/documentos");
  revalidatePath("/equipamentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
  redirect(`/equipamentos/${equipmentId}`);
}

export async function generateDl50Pdf(formData: FormData) {
  await requireCanSgq();
  const id = text(formData, "id");
  return {
    assessmentId: id,
    status: "PREPARED",
    message: "Estrutura preparada para gerar PDF da avaliação DL 50/2005.",
  };
}

export async function createDl50AssessmentTemplate(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const equipmentTypeId = text(formData, "equipmentTypeId");
  if (!equipmentTypeId) return;

  await prisma.dl50AssessmentTemplate.create({
    data: {
      equipmentTypeId,
      name: text(formData, "name") || "Template DL50",
      notes: optionalText(formData, "templateNotes"),
      ...dl50PayloadFromForm(formData),
    },
  });

  revalidatePath("/equipamentos");
}

export async function updateDl50AssessmentTemplate(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = optionalText(formData, "equipmentId");
  if (!id) return;

  await prisma.dl50AssessmentTemplate.update({
    where: { id },
    data: {
      name: text(formData, "name") || "Template DL50",
      active: text(formData, "active") !== "false",
      notes: optionalText(formData, "templateNotes"),
      ...dl50PayloadFromForm(formData),
    },
  });

  revalidatePath("/equipamentos");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function applyDl50TemplateToEquipment(formData: FormData) {
  const user = await requireCanSgq();
  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");
  const templateId = text(formData, "templateId");
  if (!equipmentId || !templateId) return;

  const template = await prisma.dl50AssessmentTemplate.findUnique({ where: { id: templateId } });
  const equipment = await prisma.equipment.findUnique({ where: { id: equipmentId }, select: { equipmentTypeId: true } });
  if (!template || !equipment || equipment.equipmentTypeId !== template.equipmentTypeId) return;

  const payload = dl50PayloadFromTemplate(template);
  const generated = generateDl50ConclusionFromPayload(payload);
  const version = await nextDl50Version(prisma, equipmentId);
  const assessment = await prisma.equipmentDl50Assessment.create({
    data: {
      equipmentId,
      version,
      ...payload,
      conclusion: generated.conclusion,
      status: generated.status,
      createdById: user.id,
    },
  });

  await createDl50AssessmentDocument(prisma, assessment, user.id);

  revalidatePath("/documentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function applyDl50TemplateToEquipments(formData: FormData) {
  const user = await requireCanSgq();
  const prisma = getPrisma();
  const templateId = text(formData, "templateId");
  const equipmentIds = formData
    .getAll("equipmentId")
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  if (!templateId || equipmentIds.length === 0) return;

  const template = await prisma.dl50AssessmentTemplate.findUnique({ where: { id: templateId } });
  if (!template) return;

  const validEquipment = await prisma.equipment.findMany({
    where: { id: { in: equipmentIds } },
    select: { id: true },
  });

  const payload = dl50PayloadFromTemplate(template);
  const generated = generateDl50ConclusionFromPayload(payload);

  for (const equipment of validEquipment) {
    const version = await nextDl50Version(prisma, equipment.id);
    const assessment = await prisma.equipmentDl50Assessment.create({
      data: {
        equipmentId: equipment.id,
        version,
        ...payload,
        conclusion: generated.conclusion,
        status: generated.status,
        createdById: user.id,
      },
    });
    await createDl50AssessmentDocument(prisma, assessment, user.id);
    revalidatePath(`/equipamentos/${equipment.id}`);
  }

  revalidatePath("/documentos");
  revalidatePath("/equipamentos");
}

export async function createEquipmentTypeWithChecklist(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const typeName = text(formData, "typeName");
  const templateTitle = text(formData, "templateTitle") || `Checklist ${typeName}`;
  const rawItems = text(formData, "items");
  const itemChecks = formData.getAll("itemCheck").filter((value): value is string => typeof value === "string");
  const itemExpectedConditions = formData.getAll("itemExpectedCondition").filter((value): value is string => typeof value === "string");
  const itemPhotoRequired = new Set(formData.getAll("itemPhotoRequired").filter((value): value is string => typeof value === "string"));
  const structuredItems = itemChecks
    .map((check, index) => {
      const trimmedCheck = check.trim();
      return trimmedCheck
        ? {
            order: index + 1,
            check: trimmedCheck,
            expectedCondition: itemExpectedConditions[index]?.trim() || "Condicao conforme criterio definido",
            photoRequired: itemPhotoRequired.has(String(index)),
          }
        : null;
    })
    .filter((item) => item !== null);
  const items = rawItems
    .split(/\r?\n/)
    .map((line, index) => {
      const [check, expectedCondition = "Condição a definir", photoFlag = ""] = line.split("|").map((part) => part.trim());
      return check
        ? {
            order: index + 1,
            check,
            expectedCondition,
            photoRequired: photoFlag.toLowerCase() === "foto" || photoFlag.toLowerCase() === "photo",
          }
        : null;
    })
    .filter((item) => item !== null);

  const checklistItems = structuredItems.length > 0 ? structuredItems : items;

  if (!typeName || checklistItems.length === 0) {
    return;
  }

  await prisma.equipmentType.upsert({
    where: { name: typeName },
    update: {
      description: optionalText(formData, "description"),
      checklistTemplates: {
        create: {
          title: templateTitle,
          version: text(formData, "version") || "1.0",
          notes: optionalText(formData, "notes"),
          items: { create: checklistItems },
        },
      },
    },
    create: {
      name: typeName,
      description: optionalText(formData, "description"),
      checklistTemplates: {
        create: {
          title: templateTitle,
          version: text(formData, "version") || "1.0",
          notes: optionalText(formData, "notes"),
          items: { create: checklistItems },
        },
      },
    },
  });

  revalidatePath("/checklists");
  revalidatePath("/equipamentos");
}

export async function updateChecklistTemplate(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const templateId = text(formData, "templateId");
  const typeName = text(formData, "typeName");
  const itemIds = formData.getAll("itemId").filter((value): value is string => typeof value === "string");
  const itemChecks = formData.getAll("itemCheck").filter((value): value is string => typeof value === "string");
  const itemExpectedConditions = formData.getAll("itemExpectedCondition").filter((value): value is string => typeof value === "string");
  const itemPhotoRequired = new Set(formData.getAll("itemPhotoRequired").filter((value): value is string => typeof value === "string"));

  if (!templateId || !typeName) return;

  const template = await prisma.checklistTemplate.findUnique({
    where: { id: templateId },
    include: { equipmentType: true, items: true },
  });
  if (!template) return;

  const keptIds = itemIds.filter(Boolean);

  await prisma.$transaction(async (tx) => {
    await tx.equipmentType.update({
      where: { id: template.equipmentTypeId },
      data: {
        name: typeName,
        description: optionalText(formData, "description"),
      },
    });

    await tx.checklistTemplate.update({
      where: { id: templateId },
      data: {
        title: text(formData, "templateTitle") || template.title,
        version: text(formData, "version") || "1.0",
        notes: optionalText(formData, "notes"),
      },
    });

    await tx.checklistItem.updateMany({
      where: { templateId, id: { notIn: keptIds.length > 0 ? keptIds : [""] } },
      data: { active: false },
    });

    for (let index = 0; index < itemChecks.length; index += 1) {
      const check = itemChecks[index]?.trim();
      if (!check) continue;

      const data = {
        order: index + 1,
        check,
        expectedCondition: itemExpectedConditions[index]?.trim() || "Condicao conforme criterio definido",
        photoRequired: itemPhotoRequired.has(String(index)),
        active: true,
      };

      const itemId = itemIds[index];
      if (itemId) {
        await tx.checklistItem.update({ where: { id: itemId }, data });
      } else {
        await tx.checklistItem.create({ data: { ...data, templateId } });
      }
    }
  });

  revalidatePath("/checklists");
  revalidatePath("/equipamentos");
  revalidatePath("/manutencao");
}

export async function duplicateChecklistTemplate(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const templateId = text(formData, "templateId");
  const requestedTypeName = text(formData, "targetTypeName");

  if (!templateId || !requestedTypeName) return;

  const source = await prisma.checklistTemplate.findUnique({
    where: { id: templateId },
    include: {
      equipmentType: true,
      items: {
        where: { active: true },
        orderBy: { order: "asc" },
      },
    },
  });

  if (!source || source.items.length === 0) return;

  let targetTypeName = requestedTypeName;
  let copyIndex = 1;

  while (await prisma.equipmentType.findUnique({ where: { name: targetTypeName }, select: { id: true } })) {
    copyIndex += 1;
    targetTypeName = `${requestedTypeName} - copia ${copyIndex}`;
  }

  const targetType = await prisma.equipmentType.create({
    data: {
      name: targetTypeName,
      description: optionalText(formData, "targetTypeDescription") ?? source.equipmentType.description,
    },
  });

  await prisma.checklistTemplate.create({
    data: {
      equipmentTypeId: targetType.id,
      title: text(formData, "targetTemplateTitle") || `Copia de ${source.title}`,
      version: text(formData, "targetVersion") || source.version || "1.0",
      notes: optionalText(formData, "targetNotes") ?? source.notes,
      items: {
        create: source.items.map((item, index) => ({
          order: index + 1,
          check: item.check,
          expectedCondition: item.expectedCondition,
          photoRequired: item.photoRequired,
          active: true,
        })),
      },
    },
  });

  revalidatePath("/checklists");
  revalidatePath("/equipamentos");
  revalidatePath("/manutencao");
}

export async function createChecklistExpectedCondition(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const name = text(formData, "name");
  if (!name) return;

  const nextCondition = await prisma.checklistExpectedCondition.findFirst({
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });

  await prisma.checklistExpectedCondition.upsert({
    where: { name },
    update: {
      active: true,
    },
    create: {
      name,
      sortOrder: (nextCondition?.sortOrder ?? 0) + 1,
    },
  });

  revalidatePath("/checklists");
}

export async function updateChecklistExpectedCondition(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const name = text(formData, "name");
  const sortOrder = intValue(formData, "sortOrder");
  if (!id || !name) return;

  await prisma.checklistExpectedCondition.update({
    where: { id },
    data: {
      name,
      sortOrder,
      active: true,
    },
  });

  revalidatePath("/checklists");
}

export async function deleteChecklistExpectedCondition(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.checklistExpectedCondition.update({
    where: { id },
    data: { active: false },
  });

  revalidatePath("/checklists");
}

function interventionPlanFromForm(formData: FormData, prefix: string, kind: InterventionKind, type: MaintenanceType) {
  if (text(formData, `${prefix}Enabled`) !== "true") {
    return null;
  }

  return {
    kind,
    type,
    frequency: enumValue(formData, `${prefix}Frequency`, taskFrequencies, "MONTHLY"),
    actions: text(formData, `${prefix}Actions`) || "Ações a definir",
    notes: optionalText(formData, `${prefix}Notes`),
  };
}

export async function createEquipmentInterventionLog(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) {
    return;
  }

  await prisma.equipmentInterventionLog.create({
    data: {
      equipmentId,
      kind: enumValue(formData, "kind", interventionKinds, "MAINTENANCE"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      title: text(formData, "title") || "Intervenção",
      performedAt: optionalDate(formData, "performedAt") ?? new Date(),
      performedBy: optionalText(formData, "performedBy"),
      actionsDone: text(formData, "actionsDone") || "Sem descrição",
      result: optionalText(formData, "result"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/equipamentos");
  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}`);
}

export async function createInternalMaintenanceChecklistRecord(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");
  const templateId = text(formData, "templateId");
  const itemIds = formData.getAll("itemId").filter((value): value is string => typeof value === "string");
  const performedAt = optionalDate(formData, "performedAt") ?? new Date();

  if (!equipmentId || !templateId || itemIds.length === 0) {
    return;
  }

  const record = await prisma.internalMaintenanceRecord.create({
    data: {
      equipmentId,
      templateId,
      documentNo: optionalText(formData, "documentNo"),
      year: intValue(formData, "year") || performedAt.getFullYear(),
      month: intValue(formData, "month") || performedAt.getMonth() + 1,
      performedAt,
      responsible: optionalText(formData, "responsible"),
      result: optionalText(formData, "result"),
      notes: optionalText(formData, "notes"),
      responses: {
        create: itemIds.map((itemId) => {
          const status = enumValue(formData, `status_${itemId}`, checklistResponseStatuses, "OK");
          const photoUrl = optionalText(formData, `photo_${itemId}`);
          return {
            itemId,
            status,
            obs: optionalText(formData, `obs_${itemId}`),
            ...(photoUrl
              ? {
                  photos: {
                    create: {
                      fileUrl: photoUrl,
                      fileName: optionalText(formData, `photoName_${itemId}`),
                      caption: optionalText(formData, `photoCaption_${itemId}`),
                    },
                  },
                }
              : {}),
          };
        }),
      },
    },
  });

  await prisma.equipmentInterventionLog.create({
    data: {
      equipmentId,
      kind: "MAINTENANCE",
      type: "INTERNAL",
      title: "Checklist de manutenção interna",
      performedAt,
      performedBy: optionalText(formData, "responsible"),
      actionsDone: "Checklist de manutenção interna preenchida.",
      result: optionalText(formData, "result"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/equipamentos/${equipmentId}/checklist-interna`);
  revalidatePath(`/inventario/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}/checklist-interna`);
  redirect(`/equipamentos/${equipmentId}/checklist-interna/${record.id}`);
}

export async function createConsumable(formData: FormData) {
  const user = await requireInventoryWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");
  const initialStock = decimal(formData, "currentStock") || decimal(formData, "amount");
  if (Number(initialStock) < 0) throw new Error("O stock não pode ser negativo.");

  const consumable = await prisma.consumable.create({
    data: {
      name: text(formData, "title") || text(formData, "name"),
      category: text(formData, "category") || "Consumível",
      productType: parseProductType(formData.get("productType")),
      unit: text(formData, "unit") || "un",
      currentStock: initialStock,
      minimumStock: decimal(formData, "minimumStock"),
      unitCost: decimal(formData, "unitCost"),
      packageQuantity: optionalText(formData, "packageQuantity") ? decimal(formData, "packageQuantity") : null,
      packageUnit: optionalText(formData, "packageUnit"),
      folderUrl: optionalText(formData, "folderUrl"),
      location: optionalText(formData, "location"),
      shelfZone: optionalText(formData, "shelfZone"),
      supplier: optionalText(formData, "supplier"),
      notes: optionalText(formData, "notes"),
      equipmentId,
    },
  });

  if (Number(initialStock) > 0) {
    await prisma.consumableMovement.create({
      data: {
        consumableId: consumable.id,
        type: "ENTRADA_INICIAL",
        quantity: initialStock,
        reason: "Criação do produto",
        userId: user.id,
      },
    });
  }

  revalidatePath("/");
  revalidatePath("/inventario");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function updateConsumable(formData: FormData) {
  const user = await requireInventoryWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = optionalText(formData, "equipmentId");

  if (!id) return { error: "Produto não identificado." };

  const enteredStock = decimal(formData, "currentStock");
  if (Number(enteredStock) < 0) return { error: "O stock não pode ser negativo." };
  const packageQuantity = optionalText(formData, "packageQuantity") ? decimal(formData, "packageQuantity") : null;
  const packageUnit = optionalText(formData, "packageUnit");
  if (packageQuantity !== null && Number(packageQuantity) <= 0) return { error: "A quantidade por embalagem tem de ser positiva." };
  if (Boolean(packageQuantity) !== Boolean(packageUnit)) return { error: "Preenche a quantidade por embalagem e a unidade técnica em conjunto." };
  const result = await prisma.$transaction(async tx => {
    const [current] = await tx.$queryRaw<{ currentStock: string; stockUnitsPerOuterBox: number | null; packageQuantity: string | null; packageUnit: string | null }[]>`SELECT "currentStock"::text, "stockUnitsPerOuterBox", "packageQuantity"::text, "packageUnit" FROM "Consumable" WHERE id = ${id} FOR UPDATE`;
    if (!current) return { error: "O produto já não está no inventário." };
    if (current.stockUnitsPerOuterBox && !Number.isInteger(Number(enteredStock))) return { error: "Indica um número inteiro de embalagens internas." };
    let newStock = enteredStock;
    if (text(formData, "stockCountUnit") === "CONTENT") {
      if (!Number.isInteger(Number(enteredStock)) || !Number(current.packageQuantity)) return { error: "Indica um número inteiro de embalagens internas." };
      newStock = (Number(enteredStock) / Number(current.packageQuantity)).toFixed(8);
    }
    if (current?.packageQuantity && (Number(current.packageQuantity) !== Number(packageQuantity) || current.packageUnit?.toLowerCase() !== packageUnit?.toLowerCase())) {
      const history = await tx.consumableMovement.count({ where: { consumableId: id } });
      if (history > 0) return { error: "Este produto já tem movimentos. Mantém a quantidade e a unidade da embalagem ou cria uma ficha para a nova embalagem." };
    }

    await tx.consumable.update({
      where: { id },
      data: {
        name: text(formData, "name"),
        category: text(formData, "category") || "Consumivel",
        productType: parseProductType(formData.get("productType")),
        unit: text(formData, "unit") || "un",
        currentStock: newStock,
        minimumStock: decimal(formData, "minimumStock"),
        unitCost: decimal(formData, "unitCost"),
        packageQuantity: optionalText(formData, "packageQuantity") ? decimal(formData, "packageQuantity") : null,
        packageUnit: optionalText(formData, "packageUnit"),
        folderUrl: optionalText(formData, "folderUrl"),
        location: optionalText(formData, "location"),
        shelfZone: optionalText(formData, "shelfZone"),
        supplier: optionalText(formData, "supplier"),
        notes: optionalText(formData, "notes"),
        equipmentId,
      },
    });

    const delta = Number(newStock) - Number(current?.currentStock ?? 0);
    if (delta !== 0) {
      await tx.consumableMovement.create({
        data: {
          consumableId: id,
          type: delta > 0 ? "ENTRADA_MANUAL" : "SAIDA_MANUAL",
          quantity: Math.abs(delta).toFixed(8),
          reason: "Ajuste manual de stock",
          userId: user.id,
        },
      });
    }
    return { saved: true };
  });
  if (result.error) return result;

  revalidatePath("/inventario");
  revalidatePath(`/inventario/consumiveis/${id}`);
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  return result;
}

export async function deleteConsumable(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.consumable.delete({ where: { id } });
  revalidatePath("/inventario");
  redirect("/inventario");
}

function storagePositionCode(formData: FormData) {
  const code = normalizedCodification(formData, "code");
  if (code) return code;

  const shelf = text(formData, "shelf").toUpperCase();
  const level = text(formData, "level").toUpperCase();
  return shelf && level ? `${shelf}.${level}` : "";
}

function storageStatus(formData: FormData) {
  const status = text(formData, "status").toUpperCase();
  return ["ORGANIZED", "REVIEW", "EMPTY"].includes(status) ? status : "ORGANIZED";
}

async function ensureUniqueStorageCode(
  prisma: ReturnType<typeof getPrisma>,
  code: string,
  currentId: string | null,
) {
  const duplicate = await prisma.storagePosition.findFirst({
    where: {
      code,
      ...(currentId ? { id: { not: currentId } } : {}),
    },
    select: { code: true, title: true },
  });

  if (duplicate) {
    redirectWithError(
      "/localizacoes",
      `A posição "${duplicate.code}" já está registada. Usa outro código ou edita a posição existente.`,
    );
  }
}

export async function createStoragePosition(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const code = storagePositionCode(formData);
  const shelf = text(formData, "shelf").toUpperCase();
  const level = text(formData, "level").toUpperCase();

  if (!code || !shelf || !level || !text(formData, "contents")) {
    redirectWithError("/localizacoes", "Preenche pelo menos estante, nível e conteúdo da posição.");
  }

  await ensureUniqueStorageCode(prisma, code, null);

  await prisma.storagePosition.create({
    data: {
      code,
      room: optionalText(formData, "room"),
      shelf,
      level,
      title: optionalText(formData, "title"),
      contents: text(formData, "contents"),
      notes: optionalText(formData, "notes"),
      photoUrl: optionalText(formData, "photoUrl"),
      status: storageStatus(formData),
      createdById: user.id,
      updatedById: user.id,
    },
  });

  revalidatePath("/localizacoes");
}

export async function updateStoragePosition(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const code = storagePositionCode(formData);
  const shelf = text(formData, "shelf").toUpperCase();
  const level = text(formData, "level").toUpperCase();

  if (!id) return;
  if (!code || !shelf || !level || !text(formData, "contents")) {
    redirectWithError("/localizacoes", "Preenche pelo menos estante, nível e conteúdo da posição.");
  }

  await ensureUniqueStorageCode(prisma, code, id);

  await prisma.storagePosition.update({
    where: { id },
    data: {
      code,
      room: optionalText(formData, "room"),
      shelf,
      level,
      title: optionalText(formData, "title"),
      contents: text(formData, "contents"),
      notes: optionalText(formData, "notes"),
      photoUrl: optionalText(formData, "photoUrl"),
      status: storageStatus(formData),
      updatedById: user.id,
    },
  });

  revalidatePath("/localizacoes");
}

export async function deleteStoragePosition(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.storagePosition.delete({ where: { id } });
  revalidatePath("/localizacoes");
}

export async function createConsumableStockOut(formData: FormData) {
  const user = await requireInventoryWrite();
  const prisma = getPrisma();
  const consumableId = text(formData, "consumableId");
  const entered = Number(decimalString(text(formData, "quantity"), 8));
  const reason = optionalText(formData, "reason") || "Baixa direta de stock";

  if (!consumableId || entered <= 0) return;

  await prisma.$transaction(async (tx) => {
    const product = await tx.consumable.findUniqueOrThrow({ where: { id: consumableId } });
    const quantity = toStockQuantity(product, entered, text(formData, "quantityUnit") || "STOCK");
    await decrementStock(tx, consumableId, quantity);

    await tx.consumableMovement.create({
      data: {
        consumableId,
        type: "SAIDA_DIRETA",
        quantity: quantity.toFixed(8),
        reason,
        userId: user.id,
      },
    });
  });

  revalidatePath("/inventario");
  revalidatePath(`/inventario/consumiveis/${consumableId}`);
}

export async function createConsumableStockIn(formData: FormData) {
  const user = await requireInventoryWrite();
  const prisma = getPrisma();
  const consumableId = text(formData, "consumableId");
  const entered = Number(decimalString(text(formData, "quantity"), 8));
  const reason = optionalText(formData, "reason") || "Entrada direta de stock";

  if (!consumableId || entered <= 0) return;

  await prisma.$transaction(async (tx) => {
    const product = await tx.consumable.findUniqueOrThrow({ where: { id: consumableId } });
    const quantity = toStockQuantity(product, entered, text(formData, "quantityUnit") || "STOCK");
    await tx.consumable.update({
      where: { id: consumableId },
      data: { currentStock: { increment: quantity } },
    });

    await tx.consumableMovement.create({
      data: {
        consumableId,
        type: "ENTRADA_DIRETA",
        quantity: quantity.toFixed(8),
        reason,
        userId: user.id,
      },
    });
  });

  revalidatePath("/inventario");
  revalidatePath(`/inventario/consumiveis/${consumableId}`);
}

export async function createMaintenanceLog(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) {
    return;
  }

  await prisma.maintenanceLog.create({
    data: {
      title: text(formData, "title") || "Manutenção",
      description: optionalText(formData, "description"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      date: optionalDate(formData, "date") ?? new Date(),
      cost: decimal(formData, "amount"),
      supplier: optionalText(formData, "supplier"),
      costCenter: optionalText(formData, "costCenter"),
      performedBy: optionalText(formData, "performedBy"),
      nextDate: optionalDate(formData, "nextDate"),
      notes: optionalText(formData, "notes"),
      equipmentId,
    },
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
}

export async function createExecutedMaintenanceWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) return;

  await prisma.$transaction(async (tx) => {
    const title = text(formData, "title") || "Manutencao";
    const type = enumValue(formData, "type", maintenanceTypes, "INTERNAL");
    const startedAt = optionalDateTime(formData, "startedAt") ?? optionalDate(formData, "date") ?? new Date();
    const closedAt = optionalDateTime(formData, "closedAt") ?? startedAt;
    const totalWorkSeconds = Math.max(Math.floor((closedAt.getTime() - startedAt.getTime()) / 1000), 0);
    const extraCost = decimalNumber(text(formData, "amount"));
    const laborCost = Number(((totalWorkSeconds / 3600) * Number(user.hourlyRate ?? 0)).toFixed(2));
    const machineStopped = text(formData, "machineStopped") === "YES";

    const workOrder = await tx.workOrder.create({
      data: {
        number: await nextWorkOrderNumber(),
        title,
        type,
        status: "VALIDATED",
        openedAt: startedAt,
        startedAt,
        closedAt,
        validatedAt: closedAt,
        totalWorkSeconds,
        performedBy: optionalText(formData, "performedBy") ?? user.name,
        actionsDone: optionalText(formData, "description"),
        result: "Aprovado",
        notes: optionalText(formData, "notes"),
        equipmentId,
      },
    });

    const consumableCost = await consumeWorkOrderConsumables(tx, workOrder, formData, user.id);
    const totalCost = Number((extraCost + laborCost + consumableCost).toFixed(2));
    const costNotes = [
      optionalText(formData, "notes"),
      `OP: ${workOrder.number}`,
      `Tempo OP: ${durationNote(totalWorkSeconds)}`,
      `Maquina parada: ${machineStopped ? "Sim" : "Nao"}`,
      `Mao de obra: ${laborCost.toFixed(2)} EUR`,
      `Consumiveis: ${consumableCost.toFixed(2)} EUR`,
      extraCost > 0 ? `Outros custos: ${extraCost.toFixed(2)} EUR` : null,
      `Total: ${totalCost.toFixed(2)} EUR`,
    ].filter(Boolean).join("\n");

    const maintenanceLog = await tx.maintenanceLog.create({
      data: {
        title,
        description: optionalText(formData, "description"),
        type,
        date: startedAt,
        cost: totalCost.toFixed(2),
        supplier: optionalText(formData, "supplier"),
        costCenter: optionalText(formData, "costCenter"),
        performedBy: optionalText(formData, "performedBy") ?? user.name,
        nextDate: optionalDate(formData, "nextDate"),
        notes: costNotes,
        equipmentId,
      },
    });

    await tx.workOrder.update({
      where: { id: workOrder.id },
      data: { maintenanceLogId: maintenanceLog.id, notes: costNotes },
    });
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath("/inventario");
}

export async function updateMaintenanceLog(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = optionalText(formData, "equipmentId");

  if (!id || !equipmentId) {
    return;
  }

  await prisma.maintenanceLog.update({
    where: { id },
    data: {
      equipmentId,
      title: text(formData, "title") || "Manutenção",
      description: optionalText(formData, "description"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      date: optionalDate(formData, "date") ?? new Date(),
      cost: decimal(formData, "amount"),
      supplier: optionalText(formData, "supplier"),
      costCenter: optionalText(formData, "costCenter"),
      performedBy: optionalText(formData, "performedBy"),
      nextDate: optionalDate(formData, "nextDate"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/manutencao");
  revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function deleteMaintenanceLog(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) {
    return;
  }

  await prisma.maintenanceLog.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/manutencao");
}

function addMonthsClamped(date: Date, months: number, targetDay: number) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months, 1);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(targetDay, lastDay));
  return next;
}

function nextMaintenanceDate(date: Date, frequency: TaskFrequency, targetDay = date.getDate()) {
  if (frequency === "DAILY") {
    const next = new Date(date);
    next.setDate(next.getDate() + 1);
    return next;
  }

  if (frequency === "WEEKLY") {
    const next = new Date(date);
    next.setDate(next.getDate() + 7);
    return next;
  }

  return addMonthsClamped(date, monthIntervals[frequency] || 1, targetDay);
}

function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function dayBounds(date: Date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);

  return { start, end };
}

function yearBounds(year: number) {
  return {
    start: new Date(year, 0, 1),
    end: new Date(year, 11, 31, 23, 59, 59, 999),
  };
}

function generateMaintenanceDates(year: number, startDate: Date, frequency: TaskFrequency) {
  const dates: Date[] = [];
  const { start: yearStart, end: yearEnd } = yearBounds(year);
  const targetDay = startDate.getDate();
  let cursor = new Date(startDate);

  if (cursor > yearEnd) return dates;

  while (cursor < yearStart) {
    cursor = nextMaintenanceDate(cursor, frequency, targetDay);
  }

  while (cursor <= yearEnd) {
    dates.push(new Date(cursor));
    cursor = nextMaintenanceDate(cursor, frequency, targetDay);
  }

  return dates;
}

async function createNextMaintenanceSchedule(tx: Prisma.TransactionClient, scheduleId: string | null) {
  if (!scheduleId) return;

  const schedule = await tx.maintenanceSchedule.findUnique({
    where: { id: scheduleId },
    include: { equipment: { select: { status: true } } },
  });
  if (!schedule || schedule.status === "CANCELED") return;
  if (["INACTIVE", "DISCARDED"].includes(schedule.equipment.status)) return;

  const recurringFrequencies: readonly TaskFrequency[] = [
    "MONTHLY",
    "EVERY_TWO_MONTHS",
    "QUARTERLY",
    "FOUR_MONTHLY",
    "SEMIANNUAL",
    "ANNUAL",
    "BIENNIAL",
    "FIVE_YEAR",
  ];
  if (!recurringFrequencies.includes(schedule.frequency)) return;

  const nextScheduledAt = nextMaintenanceDate(schedule.scheduledAt, schedule.frequency);
  const { start, end } = dayBounds(nextScheduledAt);
  const existing = await tx.maintenanceSchedule.findFirst({
    where: {
      equipmentId: schedule.equipmentId,
      title: schedule.title,
      type: schedule.type,
      frequency: schedule.frequency,
      status: { not: "CANCELED" },
      scheduledAt: { gte: start, lte: end },
    },
    select: { id: true },
  });

  if (existing) return;

  await tx.maintenanceSchedule.create({
    data: {
      title: schedule.title,
      description: schedule.description,
      type: schedule.type,
      status: "SCHEDULED",
      scheduledAt: nextScheduledAt,
      frequency: schedule.frequency,
      supplier: schedule.supplier,
      costCenter: schedule.costCenter,
      notes: schedule.notes,
      equipmentId: schedule.equipmentId,
      assignedToId: schedule.assignedToId,
    },
  });
}

export async function createAnnualMaintenanceSchedule(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) {
    return;
  }

  const equipment = await prisma.equipment.findUnique({
    where: { id: equipmentId },
    select: { name: true, status: true },
  });
  if (!equipment || ["INACTIVE", "DISCARDED"].includes(equipment.status)) {
    revalidatePath("/plano");
    revalidatePath("/manutencao");
    revalidatePath(`/equipamentos/${equipmentId}`);
    return;
  }

  const startDate = optionalDate(formData, "startDate") ?? new Date();
  const requestedYear = intValue(formData, "targetYear");
  const year = requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : startDate.getFullYear();
  const frequency = enumValue(formData, "frequency", taskFrequencies, "MONTHLY");
  const title = text(formData, "title") || "Manutenção programada";
  const type = enumValue(formData, "type", maintenanceTypes, "INTERNAL");
  const dates = generateMaintenanceDates(year, startDate, frequency);
  const assignedUser = await findAssignableAlertUser(prisma, optionalText(formData, "assignedToId"));
  const { start: yearStart, end: yearEnd } = yearBounds(year);
  const existingSchedules = await prisma.maintenanceSchedule.findMany({
    where: {
      equipmentId,
      title,
      type,
      frequency,
      status: { not: "CANCELED" },
      scheduledAt: { gte: yearStart, lte: yearEnd },
    },
    select: { scheduledAt: true },
  });
  const existingDates = new Set(existingSchedules.map((schedule) => dateKey(schedule.scheduledAt)));
  const newDates = dates.filter((scheduledAt) => !existingDates.has(dateKey(scheduledAt)));

  if (newDates.length === 0) {
    revalidatePath("/");
    revalidatePath("/manutencao");
    revalidatePath(`/equipamentos/${equipmentId}`);
    return;
  }

  await prisma.maintenanceSchedule.createMany({
    data: newDates.map((scheduledAt) => ({
      title,
      description: optionalText(formData, "description"),
      type,
      scheduledAt,
      frequency,
      supplier: optionalText(formData, "supplier"),
      costCenter: optionalText(formData, "costCenter"),
      notes: optionalText(formData, "notes"),
      equipmentId,
      assignedToId: assignedUser?.id ?? null,
    })),
  });

  if (assignedUser) {
    await notifyAssignedUser(prisma, assignedUser, {
      title: "Manutenção atribuída",
      body: `${title} - ${equipment.name} - ${newDates.length} agendamento(s)`,
      href: "/plano",
      tag: `maintenance-${equipmentId}-${year}-${title}-assigned`,
      label: "Notificacao push da atribuicao da manutencao",
    });
  }

  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
  revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function updateEquipmentMaintenanceInterval(formData: FormData) {
  await requireCanManage();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");
  const frequency = text(formData, "frequency") as TaskFrequency;
  const dateText = text(formData, "scheduledAt");
  const scheduledAt = new Date(`${dateText}T12:00:00Z`);
  if (!id || !equipmentId || !taskFrequencies.includes(frequency) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dateText) || !Number.isFinite(scheduledAt.getTime()) ||
      scheduledAt.toISOString().slice(0, 10) !== dateText) {
    throw new Error("Indica uma periodicidade e uma data válidas.");
  }
  const result = await getPrisma().maintenanceSchedule.updateMany({
    where: { id, equipmentId, status: "SCHEDULED", workOrder: { is: null } },
    data: { frequency, scheduledAt },
  });
  if (result.count !== 1) throw new Error("Este agendamento já tem uma OP ou não está disponível para edição.");
  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/manutencao/${id}`);
  revalidatePath("/manutencao");
  revalidatePath("/plano");
  revalidatePath("/");
}

export async function updateMaintenanceSchedule(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = optionalText(formData, "equipmentId");

  if (!id || !equipmentId) {
    return;
  }

  const existingSchedule = await prisma.maintenanceSchedule.findUnique({
    where: { id },
    select: { assignedToId: true },
  });
  if (!existingSchedule) return;

  const assignedUser = await findAssignableAlertUser(prisma, optionalText(formData, "assignedToId"));
  const schedule = await prisma.maintenanceSchedule.update({
    where: { id },
    data: {
      equipmentId,
      title: text(formData, "title") || "Manutenção programada",
      description: optionalText(formData, "description"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      status: enumValue(formData, "status", maintenanceScheduleStatuses, "SCHEDULED"),
      scheduledAt: optionalDate(formData, "scheduledAt") ?? new Date(),
      frequency: enumValue(formData, "frequency", taskFrequencies, "MONTHLY"),
      supplier: optionalText(formData, "supplier"),
      costCenter: optionalText(formData, "costCenter"),
      notes: optionalText(formData, "notes"),
      assignedToId: assignedUser?.id ?? null,
    },
    include: { equipment: { select: { name: true } } },
  });

  if (assignedUser && assignedUser.id !== existingSchedule.assignedToId) {
    await notifyAssignedUser(prisma, assignedUser, {
      title: "Manutenção atribuída",
      body: `${schedule.title} - ${schedule.equipment.name} - ${schedule.scheduledAt.toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" })}`,
      href: "/plano",
      tag: `maintenance-${schedule.id}-assigned`,
      label: "Notificacao push da atribuicao da manutencao",
    });
  }

  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
}

export async function deleteMaintenanceSchedule(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) {
    return;
  }

  await prisma.maintenanceSchedule.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
}

async function nextWorkOrderNumber() {
  const prisma = getPrisma();

  const lastWorkOrder = await prisma.workOrder.findFirst({
    orderBy: { sequence: "desc" },
    select: { sequence: true },
  });

  return `OP-${String((lastWorkOrder?.sequence ?? 0) + 1).padStart(5, "0")}`;
}

async function nextTicketNumber() {
  const prisma = getPrisma();

  const lastTicket = await prisma.maintenanceTicket.findFirst({
    orderBy: { openedAt: "desc" },
    select: { number: true },
  });

  const lastNumber = Number(lastTicket?.number?.replace(/\D/g, "") || 0);
  return `TK-${String(lastNumber + 1).padStart(5, "0")}`;
}

function elapsedSeconds(startedAt: Date | null, end = new Date()) {
  if (!startedAt) return 0;
  return Math.max(Math.floor((end.getTime() - startedAt.getTime()) / 1000), 0);
}

function optionalDateTime(formData: FormData, key: string) {
  const value = optionalText(formData, key);
  return parseLisbonDateTimeInput(value);
}

function durationNote(seconds: number) {
  const safeSeconds = Math.max(seconds, 0);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function auditNote(title: string, userName: string, note?: string | null) {
  const timestamp = new Date().toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Lisbon" });
  return `[${timestamp}] ${title} por ${userName}: ${note?.trim() || "Sem observacoes"}`;
}

function minutesFromClock(value?: string | null) {
  const [hours, minutes] = String(value || "").split(":").map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function canReceiveTimedAlerts(user: {
  notifyStartTime?: string | null;
  notifyEndTime?: string | null;
  notifyDays?: string | null;
  telegramEnabled?: boolean | null;
}) {
  const now = new Date();
  const lisbonNow = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Lisbon" }));
  const day = lisbonNow.getDay();
  const allowedDays = (user.notifyDays || "1,2,3,4,5")
    .split(",")
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isFinite(value));

  if (allowedDays.length > 0 && !allowedDays.includes(day)) return false;

  const start = minutesFromClock(user.notifyStartTime) ?? 0;
  const end = minutesFromClock(user.notifyEndTime) ?? 24 * 60 - 1;
  const current = lisbonNow.getHours() * 60 + lisbonNow.getMinutes();

  if (start <= end) return current >= start && current <= end;
  return current >= start || current <= end;
}

function ticketPriorityLabel(priority: string) {
  const labels: Record<string, string> = {
    LOW: "Baixa",
    NORMAL: "Normal",
    HIGH: "Alta",
    CRITICAL: "Crítica",
  };

  return labels[priority] ?? priority;
}

function isImmediateTicketPriority(priority: string) {
  return priority === "HIGH" || priority === "CRITICAL";
}

function escapeEmailHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderTicketAlertEmail(input: {
  heading: string;
  intro: string;
  ticketNumber: string;
  priorityLabel: string;
  title: string;
  equipmentName: string;
  problem: string;
  location?: string | null;
  openedByName?: string | null;
  assignedToName?: string | null;
  machineStopped?: boolean | null;
}) {
  const rows = [
    ["Ticket", input.ticketNumber],
    ["Urgência", input.priorityLabel],
    ["Equipamento", input.equipmentName],
    ["Localização", input.location || "Sem localização"],
    ["Aberto por", input.openedByName || "Sistema"],
    ["Responsável", input.assignedToName || "Sem responsável"],
    ["Paragem da máquina", input.machineStopped ? "Sim" : "Não"],
  ];

  return `
    <div style="margin:0;background:#f6f8fb;padding:28px;font-family:Arial,Helvetica,sans-serif;color:#111827">
      <div style="max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #dbe4ea;border-radius:12px;padding:28px">
        <p style="margin:0 0 8px;color:#b91c1c;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase">Gestão de manutenção</p>
        <h1 style="margin:0 0 10px;font-size:26px;line-height:1.2;color:#111827">${escapeEmailHtml(input.heading)}</h1>
        <p style="margin:0 0 22px;color:#475569;line-height:1.6">${escapeEmailHtml(input.intro)}</p>
        <h2 style="margin:0 0 8px;font-size:18px;color:#111827">${escapeEmailHtml(input.title)}</h2>
        <p style="margin:0 0 22px;color:#475569;line-height:1.6">${escapeEmailHtml(input.problem)}</p>
        <table style="width:100%;border-collapse:collapse;border:1px solid #dbe4ea;margin-bottom:24px">
          <tbody>
            ${rows.map(([label, value]) => `
              <tr>
                <td style="padding:10px 12px;border-bottom:1px solid #e5edf2;color:#64748b;width:170px">${escapeEmailHtml(label)}</td>
                <td style="padding:10px 12px;border-bottom:1px solid #e5edf2;font-weight:700;color:#111827">${escapeEmailHtml(value)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        <a href="${escapeEmailHtml(absoluteUrl("/tickets"))}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:700;border-radius:8px;padding:12px 18px">Abrir tickets</a>
      </div>
    </div>
  `;
}

async function sendTicketAlertEmails(recipients: string[], subject: string, html: string) {
  const uniqueRecipients = [...new Set(recipients.map((email) => email.trim().toLowerCase()).filter(isDeliverableEmail))];
  await Promise.all(uniqueRecipients.map((email) => sendGmail(email, subject, html)));
}

async function markTicketNotificationsRead(tx: Prisma.TransactionClient, ticketNumber: string) {
  await tx.notification.updateMany({
    where: { title: `Novo ticket ${ticketNumber}`, readAt: null },
    data: { readAt: new Date() },
  });
}

async function refreshEquipmentMaintenanceStatus(tx: Prisma.TransactionClient, equipmentId: string) {
  const activeWorkOrders = await tx.workOrder.count({
    where: {
      equipmentId,
      status: { in: ["IN_PROGRESS", "PAUSED", "SUSPENDED", "DONE"] },
    },
  });
  const equipment = await tx.equipment.findUnique({ where: { id: equipmentId }, select: { status: true } });

  if (activeWorkOrders > 0) {
    await tx.equipment.update({ where: { id: equipmentId }, data: { status: "MAINTENANCE" } });
    return;
  }

  if (equipment?.status === "MAINTENANCE") {
    await tx.equipment.update({ where: { id: equipmentId }, data: { status: "ACTIVE" } });
  }
}

async function syncTicketConsumables(
  tx: Prisma.TransactionClient,
  ticket: { id: string; number: string },
  formData: FormData,
  userId: string,
) {
  const consumableIds = formData.getAll("consumableId").filter((value): value is string => typeof value === "string");
  const quantities = formData.getAll("quantity").filter((value): value is string => typeof value === "string");
  const quantityUnits = formData.getAll("quantityUnit").map(String);
  const usageNotes = formData.getAll("usageNotes").filter((value): value is string => typeof value === "string");
  const hasConsumableFields = consumableIds.some((value) => value.trim().length > 0) || quantities.some((value) => value.trim().length > 0);

  if (!hasConsumableFields) {
    const existingUsages = await tx.ticketConsumableUsage.findMany({ where: { ticketId: ticket.id } });
    return existingUsages.reduce((sum, usage) => sum + Number(usage.quantity ?? 0) * Number(usage.unitCost ?? 0), 0);
  }

  const oldUsages = await tx.ticketConsumableUsage.findMany({ where: { ticketId: ticket.id } });
  const oldQuantities = oldUsages.reduce<Record<string, number>>((acc, usage) => {
    acc[usage.consumableId] = (acc[usage.consumableId] ?? 0) + Number(usage.quantity ?? 0);
    return acc;
  }, {});

  await tx.ticketConsumableUsage.deleteMany({ where: { ticketId: ticket.id } });

  let consumableCost = 0;
  const newQuantities: Record<string, number> = {};

  for (let index = 0; index < consumableIds.length; index += 1) {
    const consumableId = consumableIds[index]?.trim();
    let quantityNumber = Number(decimalString(quantities[index] ?? "", 8));
    if (!consumableId && !quantityNumber) continue;
    if (!consumableId || quantityNumber <= 0) throw new Error("Seleciona o consumível e indica uma quantidade positiva.");

    const consumable = await tx.consumable.findUnique({ where: { id: consumableId } });
    if (!consumable) throw new Error("Produto não encontrado.");
    quantityNumber = toStockQuantity(consumable, quantityNumber, quantityUnits[index] || "STOCK");

    const unitCost = Number(consumable.unitCost ?? 0);
    newQuantities[consumableId] = (newQuantities[consumableId] ?? 0) + quantityNumber;
    consumableCost += quantityNumber * unitCost;

    await tx.ticketConsumableUsage.create({
      data: {
        ticketId: ticket.id,
        consumableId,
        quantity: quantityNumber.toFixed(8),
        unitCost: unitCost.toFixed(2),
        notes: usageNotes[index] || null,
      },
    });
  }

  const affectedConsumables = new Set([...Object.keys(oldQuantities), ...Object.keys(newQuantities)]);
  for (const consumableId of affectedConsumables) {
    const delta = (newQuantities[consumableId] ?? 0) - (oldQuantities[consumableId] ?? 0);
    if (delta === 0) continue;

    await decrementStock(tx, consumableId, delta);
    await tx.consumableMovement.create({
      data: {
        consumableId,
        type: delta > 0 ? "SAIDA_TICKET" : "AJUSTE_TICKET",
        quantity: Math.abs(delta).toFixed(8),
        reason: `Ticket ${ticket.number}`,
        ticketId: ticket.id,
        userId,
      },
    });
  }

  return consumableCost;
}

async function consumeWorkOrderConsumables(
  tx: Prisma.TransactionClient,
  workOrder: { id: string; number: string },
  formData: FormData,
  userId: string,
) {
  const consumableIds = formData.getAll("consumableId").filter((value): value is string => typeof value === "string");
  const quantities = formData.getAll("quantity").filter((value): value is string => typeof value === "string");
  const quantityUnits = formData.getAll("quantityUnit").map(String);
  const usageNotes = formData.getAll("usageNotes").filter((value): value is string => typeof value === "string");

  let consumableCost = 0;

  for (let index = 0; index < consumableIds.length; index += 1) {
    const consumableId = consumableIds[index]?.trim();
    let quantityNumber = Number(decimalString(quantities[index] ?? "", 8));
    if (!consumableId && !quantityNumber) continue;
    if (!consumableId || quantityNumber <= 0) throw new Error("Seleciona o consumível e indica uma quantidade positiva.");

    const consumable = await tx.consumable.findUnique({ where: { id: consumableId } });
    if (!consumable) throw new Error("Produto não encontrado.");
    quantityNumber = toStockQuantity(consumable, quantityNumber, quantityUnits[index] || "STOCK");

    const unitCost = Number(consumable.unitCost ?? 0);
    const lineCost = quantityNumber * unitCost;
    consumableCost += lineCost;

    await decrementStock(tx, consumableId, quantityNumber);

    await tx.consumableMovement.create({
      data: {
        consumableId,
        type: "SAIDA_OP",
        quantity: quantityNumber.toFixed(8),
        reason: [
          `OP ${workOrder.number}`,
          `Custo unitario ${unitCost.toFixed(2)} EUR`,
          usageNotes[index] || null,
        ].filter(Boolean).join(" - "),
        workOrderId: workOrder.id,
        userId,
      },
    });
  }

  return consumableCost;
}

export async function savePushSubscription(subscription: PushSubscriptionPayload) {
  const user = await requireUser();

  const prisma = getPrisma();
  const endpoint = subscription.endpoint?.trim();
  const p256dh = subscription.keys?.p256dh?.trim();
  const auth = subscription.keys?.auth?.trim();

  if (!endpoint || !p256dh || !auth) return { ok: false };

  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: {
      endpoint,
      p256dh,
      auth,
      userAgent: subscription.userAgent?.slice(0, 255) ?? null,
      userId: user.id,
    },
    update: {
      p256dh,
      auth,
      userAgent: subscription.userAgent?.slice(0, 255) ?? null,
      userId: user.id,
      active: true,
    },
  });

  return { ok: true };
}

export async function disablePushSubscription(endpoint: string) {
  const user = await requireUser();

  const value = endpoint.trim();
  if (!value) return { ok: false };

  await getPrisma().pushSubscription.updateMany({
    where: { endpoint: value, userId: user.id },
    data: { active: false },
  });

  return { ok: true };
}

export async function sendTestPushNotification() {
  const user = await requireUser();

  const result = await sendPushNotifications([user.id], {
    title: "Teste de alerta",
    body: "Esta é uma simulação. Não alterou tickets, tarefas nem o plano do dia.",
    url: isCommunicationOnlyRole(user.role) || user.role === "TICKET" || user.productionCoordinator ? "/imagem-comunicacao" : user.role === "SGQ" && user.qualityExecutor ? "/producao" : "/plano",
    tag: `teste-alerta-${user.id}-${Date.now()}`,
  });

  if (result.sent > 0) {
    return { ok: true, message: "Teste enviado para este dispositivo." };
  }

  return {
    ok: false,
    message: "Não encontrei alertas ativos neste utilizador/dispositivo.",
  };
}

async function runNotificationTask(task: Promise<unknown>, label: string) {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const guardedTask = task.catch((error) => {
    console.error(`${label} falhou`, error);
  });

  await Promise.race([
    guardedTask,
    new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, 3500);
    }),
  ]);

  if (timeout) clearTimeout(timeout);
}

type AssignmentAlertRecipient = {
  id: string;
  name: string;
  email: string;
  notifyStartTime: string | null;
  notifyEndTime: string | null;
  notifyDays: string | null;
  telegramChatId: string | null;
  telegramEnabled: boolean;
};

const assignmentAlertUserSelect = {
  id: true,
  name: true,
  email: true,
  notifyStartTime: true,
  notifyEndTime: true,
  notifyDays: true,
  telegramChatId: true,
  telegramEnabled: true,
} satisfies Prisma.UserSelect;

async function findAssignableAlertUser(prisma: ReturnType<typeof getPrisma>, userId: string | null) {
  if (!userId) return null;

  return prisma.user.findFirst({
    where: { id: userId, active: true, role: { in: ["ADMIN", "MANAGER", "USER"] } },
    select: assignmentAlertUserSelect,
  });
}

async function notifyAssignedUser(
  prisma: ReturnType<typeof getPrisma>,
  user: AssignmentAlertRecipient,
  alert: { title: string; body: string; href: string; tag: string; label: string },
) {
  await prisma.notification.create({
    data: {
      userId: user.id,
      title: alert.title,
      body: alert.body,
      href: alert.href,
    },
  });

  await runNotificationTask(
    sendPushNotifications([user.id], {
      title: alert.title,
      body: alert.body,
      url: alert.href,
      tag: alert.tag,
    }),
    alert.label,
  );
}

export async function createMaintenanceTicket(formData: FormData) {
  const user = await requireUser();

  if (isCommunicationOnlyRole(user.role) || user.role === "VIEWER" || isQualityRole(user.role)) {
    return;
  }
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");
  const problem = text(formData, "problem");

  if (!equipmentId || !problem) return;

  const equipment = await prisma.equipment.findUnique({ where: { id: equipmentId } });
  if (!equipment) return;

  if (user.role === "TICKET" || user.role === "USER") {
    const allowedEquipment = await prisma.ticketEquipmentAccess.findMany({
      where: { userId: user.id },
      select: { equipmentId: true },
    });
    const hasAccess = allowedEquipment.some((access) => access.equipmentId === equipmentId);
    if (user.role === "TICKET" ? !hasAccess : allowedEquipment.length > 0 && !hasAccess) {
      return;
    }
  }

  const title = text(formData, "title") || `Avaria - ${equipment.name}`;
  const priority = enumValue(formData, "priority", ticketPriorities, "NORMAL");
  const requestedAssignedToId = user.role === "TICKET" ? null : optionalText(formData, "assignedToId");
  const duplicateSince = new Date(Date.now() - 60_000);
  const recentDuplicate = await prisma.maintenanceTicket.findFirst({
    where: {
      equipmentId,
      openedById: user.id,
      title,
      problem,
      openedAt: { gte: duplicateSince },
      status: { in: ["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED"] },
    },
    select: { id: true },
  });

  if (recentDuplicate) {
    revalidatePath("/tickets");
    revalidatePath("/plano");
    redirect("/tickets?created=duplicate");
  }

  const notificationData = await prisma.$transaction(async (tx) => {
    const assignedUser = requestedAssignedToId
      ? await tx.user.findFirst({
          where: { id: requestedAssignedToId, active: true, role: { in: ["ADMIN", "MANAGER", "USER"] } },
          select: assignmentAlertUserSelect,
        })
      : null;
    const ticket = await tx.maintenanceTicket.create({
      data: {
        number: await nextTicketNumber(),
        title,
        problem,
        priority,
        machineStopped: text(formData, "machineStopped") !== "false",
        location: optionalText(formData, "location") ?? equipment.location,
        equipmentId,
        openedById: user.id,
        assignedToId: assignedUser?.id ?? null,
      },
    });

    const recipients = await tx.user.findMany({
      where: { active: true, role: { in: ["ADMIN", "MANAGER", "USER"] } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        notifyStartTime: true,
        notifyEndTime: true,
        notifyDays: true,
        telegramChatId: true,
        telegramEnabled: true,
      },
    });
    const immediatePriority = isImmediateTicketPriority(ticket.priority);
    const immediateRecipients = immediatePriority
      ? recipients.filter(
          (recipient) => (recipient.role === "ADMIN" || recipient.role === "MANAGER") && recipient.id !== assignedUser?.id,
        )
      : [];
    const timedRecipients = immediateRecipients.filter(canReceiveTimedAlerts);

    if (immediateRecipients.length > 0) {
      await tx.notification.createMany({
        data: immediateRecipients.map((recipient) => ({
          userId: recipient.id,
          title: `Novo ticket ${ticket.number}`,
          body: `${equipment.name}: ${ticket.title}`,
          href: "/tickets",
        })),
      });
    }

    return {
      immediatePriority,
      recipientIds: timedRecipients.map((recipient) => recipient.id),
      telegramChatIds: timedRecipients
        .filter((recipient) => recipient.telegramEnabled !== false)
        .map((recipient) => recipient.telegramChatId)
        .filter((chatId): chatId is string => Boolean(chatId)),
      title: `Novo ticket ${ticket.number}`,
      body: `${ticketPriorityLabel(ticket.priority)} - ${equipment.name}: ${ticket.title}`,
      url: "/tickets",
      tag: `ticket-${ticket.number}`,
      assignedUser,
      assignedTitle: `Ticket atribuído ${ticket.number}`,
      assignedBody: `${ticketPriorityLabel(ticket.priority)} - ${equipment.name}: ${ticket.title}`,
      assignedTag: `ticket-${ticket.number}-assigned`,
      priorityLabel: ticketPriorityLabel(ticket.priority),
      emailRecipients: (ticket.priority === "CRITICAL" ? immediateRecipients : timedRecipients).map((recipient) => recipient.email),
      emailSubject: `${ticket.priority === "CRITICAL" ? "Ticket crítico" : "Ticket urgente"} ${ticket.number} - ${ticket.title}`,
      emailHtml: renderTicketAlertEmail({
        heading: ticket.priority === "CRITICAL" ? `Ticket crítico ${ticket.number}` : `Ticket urgente ${ticket.number}`,
        intro: "Foi aberto um ticket que requer atenção imediata.",
        ticketNumber: ticket.number,
        priorityLabel: ticketPriorityLabel(ticket.priority),
        title: ticket.title,
        equipmentName: equipment.name,
        problem: ticket.problem,
        location: ticket.location,
        openedByName: user.name,
        assignedToName: assignedUser?.name,
        machineStopped: ticket.machineStopped,
      }),
    };
  });

  if (notificationData.assignedUser) {
    await notifyAssignedUser(prisma, notificationData.assignedUser, {
      title: notificationData.assignedTitle,
      body: notificationData.assignedBody,
      href: "/tickets",
      tag: notificationData.assignedTag,
      label: "Notificacao push da atribuicao do ticket",
    });
  }

  if (notificationData.immediatePriority) {
    await runNotificationTask(
      sendPushNotifications(notificationData.recipientIds, {
        title: notificationData.title,
        body: notificationData.body,
        url: notificationData.url,
        tag: notificationData.tag,
      }),
      "Notificacao push do ticket",
    );

    await runNotificationTask(
      sendTicketAlertEmails(notificationData.emailRecipients, notificationData.emailSubject, notificationData.emailHtml),
      "Email do ticket",
    );
  }

  if (notificationData.immediatePriority && notificationData.telegramChatIds.length > 0) {
    await runNotificationTask(sendTelegramMessage(
      [
        "🚨 <b>Novo ticket de manutenção</b>",
        "",
        `<b>Urgência:</b> ${notificationData.priorityLabel}`,
        `<b>Título:</b> ${notificationData.title}`,
        `<b>Descrição:</b> ${notificationData.body}`,
        "",
        "<b>Estado:</b> Aberto",
        "<b>Link:</b> https://app-gestao-manutencao.vercel.app/tickets",
      ].join("\n"),
      notificationData.telegramChatIds,
    ), "Telegram do ticket");
  }

  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/");
  redirect("/tickets?created=1");
}

export async function resolveOwnMaintenanceTicket(formData: FormData) {
  const user = await requireUser();
  if (isCommunicationOnlyRole(user.role)) return;
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({ where: { id } });
    if (!ticket || ticket.openedById !== user.id || !["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED"].includes(ticket.status)) return;

    const completedAt = new Date();
    const activeSeconds =
      ticket.status === "IN_PROGRESS" ? elapsedSeconds(ticket.lastResumedAt ?? ticket.startedAt, completedAt) : 0;
    const totalWorkSeconds =
      ticket.totalWorkSeconds > 0
        ? ticket.totalWorkSeconds + activeSeconds
        : ticket.startedAt
        ? elapsedSeconds(ticket.startedAt, completedAt)
        : activeSeconds;
    const downtimeSeconds = ticket.machineStopped ? elapsedSeconds(ticket.openedAt, completedAt) : 0;
    const solution = optionalText(formData, "solution") ?? "Resolvido pelo posto de trabalho.";
    const observations = optionalText(formData, "observations");
    const note = auditNote("Ticket concluido pelo utilizador do posto", user.name, observations);

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "DONE",
        completedAt,
        pausedAt: null,
        lastResumedAt: null,
        totalWorkSeconds,
        downtimeSeconds,
        solution,
        observations: [ticket.observations, note].filter(Boolean).join("\n"),
        completedById: user.id,
      },
    });
    await markTicketNotificationsRead(tx, ticket.number);
  });

  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/");
  redirect("/tickets?resolved=1");
}

export async function deleteMaintenanceTicket(formData: FormData) {
  await requireCanManage("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.maintenanceTicket.deleteMany({ where: { id } });

  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/");
  revalidatePath("/inventario");
  redirect("/tickets?deleted=1");
}

export async function updateMaintenanceTicketAssignee(formData: FormData) {
  await requireCanManage("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  const assignedToId = optionalText(formData, "assignedToId");
  if (!id) return;

  const ticket = await prisma.maintenanceTicket.findUnique({
    where: { id },
    include: { equipment: true, openedBy: { select: { name: true } } },
  });
  if (!ticket) return;

  const assignedUser = await findAssignableAlertUser(prisma, assignedToId);

  await prisma.maintenanceTicket.update({
    where: { id },
    data: { assignedToId: assignedUser?.id ?? null },
  });

  if (assignedUser && assignedUser.id !== ticket.assignedToId) {
    const title = `Ticket atribuído ${ticket.number}`;
    const body = `${ticketPriorityLabel(ticket.priority)} - ${ticket.equipment.name}: ${ticket.title}`;

    await prisma.notification.create({
      data: {
        userId: assignedUser.id,
        title,
        body,
        href: "/tickets",
      },
    });

    await runNotificationTask(
      sendTicketAlertEmails(
        [assignedUser.email],
        `${ticket.priority === "CRITICAL" ? "Ticket crítico atribuído" : "Ticket atribuído"} ${ticket.number} - ${ticket.title}`,
        renderTicketAlertEmail({
          heading: ticket.priority === "CRITICAL" ? `Ticket crítico atribuído ${ticket.number}` : `Ticket atribuído ${ticket.number}`,
          intro: `Este ticket foi atribuído a ${assignedUser.name}.`,
          ticketNumber: ticket.number,
          priorityLabel: ticketPriorityLabel(ticket.priority),
          title: ticket.title,
          equipmentName: ticket.equipment.name,
          problem: ticket.problem,
          location: ticket.location,
          openedByName: ticket.openedBy?.name,
          assignedToName: assignedUser.name,
          machineStopped: ticket.machineStopped,
        }),
      ),
      "Email da atribuicao do ticket",
    );

    await runNotificationTask(
      sendPushNotifications([assignedUser.id], {
        title,
        body,
        url: "/tickets",
        tag: `ticket-${ticket.number}-assigned`,
      }),
      "Notificacao push da atribuicao do ticket",
    );

    if (ticket.priority === "CRITICAL" && assignedUser.telegramEnabled !== false && assignedUser.telegramChatId) {
      await runNotificationTask(sendTelegramMessage(
        [
          "🚨 <b>Ticket atribuído</b>",
          "",
          `<b>Urgência:</b> ${ticketPriorityLabel(ticket.priority)}`,
          `<b>Título:</b> ${ticket.number} - ${ticket.title}`,
          `<b>Equipamento:</b> ${ticket.equipment.name}`,
          `<b>Responsável:</b> ${assignedUser.name}`,
          "",
          "<b>Link:</b> https://app-gestao-manutencao.vercel.app/tickets",
        ].join("\n"),
        [assignedUser.telegramChatId],
      ), "Telegram da atribuicao do ticket");
    }
  }

  revalidatePath("/tickets");
  revalidatePath("/plano");
}

export async function startMaintenanceTicket(formData: FormData) {
  const user = await requireCanWrite("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({ where: { id } });
    if (!ticket || !["OPEN", "PAUSED", "SUSPENDED"].includes(ticket.status)) return;

    const now = new Date();
    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "IN_PROGRESS",
        startedAt: ticket.startedAt ?? now,
        pausedAt: null,
        lastResumedAt: now,
        assignedToId: user.id,
        startedById: ticket.startedById ?? user.id,
      },
    });
    await markTicketNotificationsRead(tx, ticket.number);
  });
  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/inventario");
}

export async function pauseMaintenanceTicket(formData: FormData) {
  await requireCanWrite("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({ where: { id } });
    if (!ticket || ticket.status !== "IN_PROGRESS") return;

    const now = new Date();
    const activeSeconds = elapsedSeconds(ticket.lastResumedAt ?? ticket.startedAt, now);
    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "PAUSED",
        pausedAt: now,
        lastResumedAt: null,
        totalWorkSeconds: ticket.totalWorkSeconds + activeSeconds,
      },
    });
  });
  revalidatePath("/tickets");
  revalidatePath("/plano");
}

export async function suspendMaintenanceTicket(formData: FormData) {
  const user = await requireCanWrite("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({ where: { id } });
    if (!ticket || !["OPEN", "IN_PROGRESS", "PAUSED"].includes(ticket.status)) return;

    const now = new Date();
    const activeSeconds =
      ticket.status === "IN_PROGRESS" ? elapsedSeconds(ticket.lastResumedAt ?? ticket.startedAt, now) : 0;
    const note = auditNote("Ticket suspenso", user.name, optionalText(formData, "suspensionNotes"));

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "SUSPENDED",
        pausedAt: now,
        lastResumedAt: null,
        totalWorkSeconds: ticket.totalWorkSeconds + activeSeconds,
        observations: [ticket.observations, note].filter(Boolean).join("\n"),
      },
    });
  });

  revalidatePath("/tickets");
  revalidatePath("/plano");
}

export async function reopenMaintenanceTicket(formData: FormData) {
  const user = await requireCanWrite("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({ where: { id }, include: { workOrder: true } });
    if (!ticket || !["DONE", "VALIDATED"].includes(ticket.status)) return;

    const note = auditNote("Ticket reaberto", user.name, optionalText(formData, "reopenNotes"));

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "OPEN",
        completedAt: null,
        validatedAt: null,
        pausedAt: null,
        lastResumedAt: null,
        observations: [ticket.observations, note].filter(Boolean).join("\n"),
      },
    });

    if (ticket.workOrder) {
      await tx.workOrder.update({
        where: { id: ticket.workOrder.id },
        data: {
          status: "OPEN",
          closedAt: null,
          validatedAt: null,
          pausedAt: null,
          lastResumedAt: null,
          notes: [ticket.workOrder.notes, note].filter(Boolean).join("\n"),
        },
      });
      await refreshEquipmentMaintenanceStatus(tx, ticket.equipmentId);
    }
  });

  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
  revalidatePath("/");
}

export async function updateMaintenanceTicketTiming(formData: FormData) {
  const user = await requireCanManage("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  const openedAt = optionalDateTime(formData, "openedAt");
  const startedAt = optionalDateTime(formData, "startedAt");
  const pausedAt = optionalDateTime(formData, "pausedAt");
  const completedAt = optionalDateTime(formData, "completedAt");
  const validatedAt = optionalDateTime(formData, "validatedAt");
  const workHours = Number.parseInt(optionalText(formData, "workHours") ?? "0", 10);
  const workMinutes = Number.parseInt(optionalText(formData, "workMinutes") ?? "0", 10);
  const downtimeHours = Number.parseInt(optionalText(formData, "downtimeHours") ?? "0", 10);
  const downtimeMinutes = Number.parseInt(optionalText(formData, "downtimeMinutes") ?? "0", 10);
  const totalWorkSeconds = Math.max((Number.isFinite(workHours) ? workHours : 0) * 3600 + (Number.isFinite(workMinutes) ? workMinutes : 0) * 60, 0);
  const requestedDowntimeSeconds = Math.max((Number.isFinite(downtimeHours) ? downtimeHours : 0) * 3600 + (Number.isFinite(downtimeMinutes) ? downtimeMinutes : 0) * 60, 0);
  const manualHourlyRate = decimalNumber(optionalText(formData, "hourlyRate") ?? "");
  const correctionNotes = optionalText(formData, "correctionNotes");

  let equipmentId: string | null = null;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({
      where: { id },
      include: {
        assignedTo: true,
        consumables: true,
        workOrder: { include: { maintenanceLog: true } },
      },
    });
    if (!ticket) return;

    equipmentId = ticket.equipmentId;
    const hourlyRate =
      Number.isFinite(manualHourlyRate) && manualHourlyRate > 0
        ? manualHourlyRate
        : Number(ticket.assignedTo?.hourlyRate ?? user.hourlyRate ?? 0);
    const downtimeSeconds = ticket.machineStopped ? requestedDowntimeSeconds : 0;
    const consumableCost = ticket.consumables.reduce(
      (sum, usage) => sum + Number(usage.quantity ?? 0) * Number(usage.unitCost ?? 0),
      0,
    );
    const laborCost = Number(((totalWorkSeconds / 3600) * hourlyRate).toFixed(2));
    const totalCost = Number((laborCost + consumableCost).toFixed(2));
    const previous = [
      `aberto=${ticket.openedAt.toISOString()}`,
      `iniciado=${ticket.startedAt?.toISOString() ?? "sem data"}`,
      `pausado=${ticket.pausedAt?.toISOString() ?? "sem data"}`,
      `concluido=${ticket.completedAt?.toISOString() ?? "sem data"}`,
      `validado=${ticket.validatedAt?.toISOString() ?? "sem data"}`,
      `trabalho=${durationNote(ticket.totalWorkSeconds)}`,
      `paragem=${durationNote(ticket.downtimeSeconds)}`,
      `custo=${Number(ticket.totalCost).toFixed(2)} EUR`,
    ].join("; ");
    const next = [
      `aberto=${openedAt?.toISOString() ?? "sem data"}`,
      `iniciado=${startedAt?.toISOString() ?? "sem data"}`,
      `pausado=${pausedAt?.toISOString() ?? "sem data"}`,
      `concluido=${completedAt?.toISOString() ?? "sem data"}`,
      `validado=${validatedAt?.toISOString() ?? "sem data"}`,
      `trabalho=${durationNote(totalWorkSeconds)}`,
      `paragem=${durationNote(downtimeSeconds)}`,
      `custo=${totalCost.toFixed(2)} EUR`,
    ].join("; ");
    const costNote = [
      `Tempo de trabalho corrigido: ${durationNote(totalWorkSeconds)}`,
      `Tempo de paragem corrigido: ${durationNote(downtimeSeconds)}`,
      `Custo/hora aplicado: ${hourlyRate.toFixed(2)} EUR`,
      `Mao de obra corrigida: ${laborCost.toFixed(2)} EUR`,
      `Consumiveis: ${consumableCost.toFixed(2)} EUR`,
      `Total corrigido: ${totalCost.toFixed(2)} EUR`,
    ].join("\n");
    const note = auditNote("Correcao manual de datas/tempos/custo do ticket", user.name, `${previous} -> ${next}. ${correctionNotes ?? ""}\n${costNote}`);

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        openedAt: openedAt ?? ticket.openedAt,
        startedAt,
        pausedAt,
        completedAt,
        validatedAt,
        lastResumedAt: ticket.status === "IN_PROGRESS" ? startedAt ?? ticket.lastResumedAt : null,
        totalWorkSeconds,
        downtimeSeconds,
        laborCost: laborCost.toFixed(2),
        consumableCost: consumableCost.toFixed(2),
        totalCost: totalCost.toFixed(2),
        observations: [ticket.observations, note].filter(Boolean).join("\n"),
      },
    });

    if (ticket.workOrder) {
      await tx.workOrder.update({
        where: { id: ticket.workOrder.id },
        data: {
          openedAt: openedAt ?? ticket.workOrder.openedAt,
          startedAt,
          pausedAt,
          closedAt: completedAt,
          validatedAt,
          lastResumedAt: ticket.workOrder.status === "IN_PROGRESS" ? startedAt ?? ticket.workOrder.lastResumedAt : null,
          totalWorkSeconds,
          notes: [ticket.workOrder.notes, note].filter(Boolean).join("\n"),
        },
      });

      if (ticket.workOrder.maintenanceLog) {
        await tx.maintenanceLog.update({
          where: { id: ticket.workOrder.maintenanceLog.id },
          data: {
            date: completedAt ?? startedAt ?? openedAt ?? ticket.workOrder.maintenanceLog.date,
            cost: totalCost.toFixed(2),
            notes: [ticket.workOrder.maintenanceLog.notes, note].filter(Boolean).join("\n"),
          },
        });
      }
    }

    await refreshEquipmentMaintenanceStatus(tx, ticket.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
  revalidatePath("/inventario");
  revalidatePath("/equipamentos");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function completeMaintenanceTicket(formData: FormData) {
  const user = await requireCanWrite("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    const ticket = await tx.maintenanceTicket.findUnique({
      where: { id },
      include: { assignedTo: true },
    });
    if (!ticket) return;

    const completedAt = ticket.completedAt ?? new Date();
    const activeSeconds =
      ticket.status === "IN_PROGRESS" ? elapsedSeconds(ticket.lastResumedAt ?? ticket.startedAt, completedAt) : 0;

    const downtimeSeconds = ticket.machineStopped
      ? ticket.downtimeSeconds > 0
        ? ticket.downtimeSeconds
        : elapsedSeconds(ticket.openedAt, completedAt)
      : 0;

    const totalWorkSeconds =
      ticket.totalWorkSeconds > 0
        ? ticket.totalWorkSeconds + activeSeconds
        : ticket.startedAt
        ? elapsedSeconds(ticket.startedAt, completedAt)
        : ticket.totalWorkSeconds;
    const assignedHourlyRate = Number(ticket.assignedTo?.hourlyRate ?? user.hourlyRate ?? 0);
    const laborCost = (totalWorkSeconds / 3600) * assignedHourlyRate;

    const consumableCost = await syncTicketConsumables(tx, ticket, formData, user.id);

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "DONE",
        completedAt,
        pausedAt: null,
        lastResumedAt: null,
        totalWorkSeconds,
        downtimeSeconds,
        laborCost: laborCost.toFixed(2),
        consumableCost: consumableCost.toFixed(2),
        totalCost: (laborCost + consumableCost).toFixed(2),
        solution: optionalText(formData, "solution") ?? ticket.solution,
        observations: optionalText(formData, "observations") ?? ticket.observations,
        completedById: user.id,
      },
    });
    await markTicketNotificationsRead(tx, ticket.number);
  });

  revalidatePath("/tickets");
  revalidatePath("/plano");
}

export async function validateMaintenanceTicket(formData: FormData) {
  const user = await requireCanManage("tickets");
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  const ticket = await prisma.$transaction(async (tx) => {
    const currentTicket = await tx.maintenanceTicket.findUnique({
      where: { id },
      include: { assignedTo: true },
    });
    if (!currentTicket) return null;

    const completedAt = currentTicket.completedAt ?? new Date();
    const activeSeconds =
      currentTicket.status === "IN_PROGRESS" ? elapsedSeconds(currentTicket.lastResumedAt ?? currentTicket.startedAt, completedAt) : 0;
    const downtimeSeconds = currentTicket.machineStopped
      ? currentTicket.downtimeSeconds > 0
        ? currentTicket.downtimeSeconds
        : elapsedSeconds(currentTicket.openedAt, completedAt)
      : 0;
    const totalWorkSeconds =
      currentTicket.totalWorkSeconds > 0
        ? currentTicket.totalWorkSeconds + activeSeconds
        : currentTicket.startedAt
        ? elapsedSeconds(currentTicket.startedAt, completedAt)
        : 0;
    const laborCost = (totalWorkSeconds / 3600) * Number(currentTicket.assignedTo?.hourlyRate ?? user.hourlyRate ?? 0);
    const consumableCost = await syncTicketConsumables(tx, currentTicket, formData, user.id);

    await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status: "DONE",
        completedAt,
        pausedAt: null,
        lastResumedAt: null,
        downtimeSeconds,
        totalWorkSeconds,
        laborCost: laborCost.toFixed(2),
        consumableCost: consumableCost.toFixed(2),
        totalCost: (laborCost + consumableCost).toFixed(2),
        solution: optionalText(formData, "solution") ?? currentTicket.solution,
        observations: optionalText(formData, "observations") ?? currentTicket.observations,
        completedById: currentTicket.completedById ?? user.id,
      },
    });

    return tx.maintenanceTicket.findUnique({
      where: { id },
      include: {
        equipment: true,
        consumables: { include: { consumable: true } },
        openedBy: true,
        startedBy: true,
        completedBy: true,
      },
    });
  });
  if (!ticket) return;
  if (ticket.workOrderId) {
    await prisma.$transaction(async (tx) => {
      await tx.workOrder.update({
        where: { id: ticket.workOrderId! },
        data: {
          status: "VALIDATED",
          closedAt: ticket.completedAt ?? new Date(),
          validatedAt: new Date(),
          totalWorkSeconds: ticket.totalWorkSeconds,
          actionsDone: ticket.solution ?? "Ticket validado pela manutenção.",
          result: "VALIDADO",
          notes: [
            `Ticket ${ticket.number} revalidado por ${user.name}`,
            ticket.observations ? `Observacoes: ${ticket.observations}` : null,
            `Tempo de paragem da maquina: ${durationNote(ticket.downtimeSeconds)}`,
            `Tempo de trabalho da manutencao: ${durationNote(ticket.totalWorkSeconds)}`,
            `Custo total: ${Number(ticket.totalCost).toFixed(2)} EUR`,
          ].filter(Boolean).join("\n"),
        },
      });
      await tx.maintenanceTicket.update({
        where: { id },
        data: {
          status: "VALIDATED",
          validatedAt: new Date(),
          validatedById: user.id,
        },
      });
      await refreshEquipmentMaintenanceStatus(tx, ticket.equipmentId);
    });

    revalidatePath("/tickets");
    revalidatePath("/plano");
    revalidatePath("/manutencao");
    revalidatePath("/inventario");
    revalidatePath(`/equipamentos/${ticket.equipmentId}`);
    return;
  }

  const ticketCostNotes = [
    `Problema: ${ticket.problem}`,
    ticket.observations ? `Observacoes: ${ticket.observations}` : null,
    `Aberto por: ${ticket.openedBy?.name ?? "Sistema"}`,
    `Iniciado por: ${ticket.startedBy?.name ?? ticket.assignedToId ?? "Sem registo"}`,
    `Concluido por: ${ticket.completedBy?.name ?? "Sem registo"}`,
    `Validado por: ${user.name}`,
    `Paragem da maquina: ${ticket.machineStopped ? "Sim" : "Nao"}`,
    `Tempo de paragem da maquina: ${durationNote(ticket.downtimeSeconds)}`,
    `Tempo de trabalho da manutencao: ${durationNote(ticket.totalWorkSeconds)}`,
    `Mao de obra: ${Number(ticket.laborCost).toFixed(2)} EUR`,
    `Consumiveis: ${Number(ticket.consumableCost).toFixed(2)} EUR`,
    `Custo total: ${Number(ticket.totalCost).toFixed(2)} EUR`,
  ].filter(Boolean).join("\n");

  const workOrder = await prisma.workOrder.create({
    data: {
      number: await nextWorkOrderNumber(),
      title: `Ticket ${ticket.number} - ${ticket.title}`,
      type: "INTERNAL",
      status: "VALIDATED",
      openedAt: ticket.openedAt,
      startedAt: ticket.startedAt,
      closedAt: ticket.completedAt ?? new Date(),
      validatedAt: new Date(),
      totalWorkSeconds: ticket.totalWorkSeconds,
      performedBy: user.name,
      actionsDone: ticket.solution ?? "Ticket validado pela manutenção.",
      result: "VALIDADO",
      notes: ticketCostNotes,
      equipmentId: ticket.equipmentId,
    },
  });

  const consumablesText = ticket.consumables
    .map((item) => `${item.consumable.name}: ${String(item.quantity)} ${item.consumable.unit} x ${Number(item.unitCost).toFixed(2)} EUR${item.notes ? ` - ${item.notes}` : ""}`)
    .join("\n");

  const maintenanceLog = await prisma.maintenanceLog.create({
    data: {
      title: workOrder.title,
      description: ticket.solution ?? ticket.problem,
      type: "INTERNAL",
      date: ticket.completedAt ?? new Date(),
      cost: Number(ticket.totalCost).toFixed(2),
      performedBy: user.name,
      notes: consumablesText ? `${ticketCostNotes}\n\nConsumiveis:\n${consumablesText}` : ticketCostNotes,
      equipmentId: ticket.equipmentId,
    },
  });

  await prisma.workOrder.update({
    where: { id: workOrder.id },
    data: { maintenanceLogId: maintenanceLog.id },
  });

  await prisma.consumableMovement.updateMany({
    where: { ticketId: id, workOrderId: null },
    data: { workOrderId: workOrder.id },
  });

  await prisma.maintenanceTicket.update({
    where: { id },
    data: {
      status: "VALIDATED",
      validatedAt: new Date(),
      validatedById: user.id,
      workOrderId: workOrder.id,
    },
  });

  revalidatePath("/tickets");
  revalidatePath("/plano");
  revalidatePath("/manutencao");
  revalidatePath("/inventario");
  revalidatePath(`/equipamentos/${ticket.equipmentId}`);
}

export async function createWorkOrderFromSchedule(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const scheduleId = text(formData, "scheduleId");

  if (!scheduleId) return;

  const schedule = await prisma.maintenanceSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      equipment: {
        include: {
          equipmentType: {
            include: {
              checklistTemplates: {
                where: { active: true },
                orderBy: { createdAt: "desc" },
                take: 1,
              },
            },
          },
        },
      },
      workOrder: true,
    },
  });

  if (!schedule) return;
  if (["INACTIVE", "DISCARDED"].includes(schedule.equipment.status)) {
    redirect(`/manutencao/${schedule.id}`);
  }
  if (schedule.workOrder) redirect(`/manutencao/${schedule.id}`);

  const workOrder = await prisma.workOrder.create({
    data: {
      number: await nextWorkOrderNumber(),
      title: schedule.title,
      type: schedule.type,
      equipmentId: schedule.equipmentId,
      scheduleId: schedule.id,
      templateId: schedule.equipment.equipmentType?.checklistTemplates[0]?.id,
      supplier: schedule.type === "EXTERNAL" ? schedule.supplier : null,
      notes: schedule.notes,
    },
  });

  await prisma.maintenanceSchedule.update({
    where: { id: schedule.id },
    data: { status: "SCHEDULED" },
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath(`/manutencao/${schedule.id}`);
  redirect(`/manutencao/${schedule.id}?op=${workOrder.id}`);
}

export async function createManualWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) return;

  if (user.role === "USER") {
    const allowedEquipment = await prisma.ticketEquipmentAccess.findMany({
      where: { userId: user.id },
      select: { equipmentId: true },
    });
    if (allowedEquipment.length > 0 && !allowedEquipment.some((access) => access.equipmentId === equipmentId)) {
      revalidatePath("/manutencao");
      return;
    }
  }

  const now = new Date();
  const title = text(formData, "title") || "OP manual";
  const type = enumValue(formData, "type", maintenanceTypes, "INTERNAL");

  const schedule = await prisma.$transaction(async (tx) => {
    const equipment = await tx.equipment.findUnique({
      where: { id: equipmentId },
      include: {
        equipmentType: {
          include: {
            checklistTemplates: {
              where: { active: true },
              orderBy: { createdAt: "desc" },
              take: 1,
            },
          },
        },
      },
    });

    if (!equipment || ["INACTIVE", "DISCARDED"].includes(equipment.status)) return null;

    const manualSchedule = await tx.maintenanceSchedule.create({
      data: {
        title,
        description: optionalText(formData, "description"),
        type,
        status: "SCHEDULED",
        scheduledAt: now,
        frequency: "DAILY",
        supplier: optionalText(formData, "supplier"),
        costCenter: optionalText(formData, "costCenter"),
        notes: "OP manual criada para intervenção não programada.",
        equipmentId,
        assignedToId: user.id,
      },
    });

    await tx.workOrder.create({
      data: {
        number: await nextWorkOrderNumber(),
        title,
        type,
        status: "IN_PROGRESS",
        openedAt: now,
        startedAt: now,
        lastResumedAt: now,
        performedBy: user.name,
        actionsDone: optionalText(formData, "description"),
        equipmentId,
        scheduleId: manualSchedule.id,
        templateId: equipment.equipmentType?.checklistTemplates[0]?.id,
        notes: optionalText(formData, "notes"),
      },
    });

    await refreshEquipmentMaintenanceStatus(tx, equipmentId);
    return manualSchedule;
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath(`/equipamentos/${equipmentId}`);
  if (schedule) redirect(`/manutencao/${schedule.id}`);
}

export async function startWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || !["OPEN", "PAUSED", "SUSPENDED"].includes(workOrder.status)) return;

    const now = new Date();
    await tx.workOrder.update({
  where: { id: workOrderId },
  data: {
    status: "IN_PROGRESS",
    startedAt: workOrder.startedAt ?? now,
    pausedAt: null,
    lastResumedAt: now,
    performedBy: workOrder.performedBy ?? user.name,
  },
});
    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  const scheduleId = optionalText(formData, "scheduleId");
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function suspendWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || !["OPEN", "IN_PROGRESS", "PAUSED"].includes(workOrder.status)) return;

    const now = new Date();
    const activeSeconds =
      workOrder.status === "IN_PROGRESS" ? elapsedSeconds(workOrder.lastResumedAt ?? workOrder.startedAt, now) : 0;
    const suspensionNote = auditNote("OP suspensa", user.name, optionalText(formData, "suspensionNotes"));

    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "SUSPENDED",
        pausedAt: now,
        lastResumedAt: null,
        totalWorkSeconds: workOrder.totalWorkSeconds + activeSeconds,
        notes: [workOrder.notes, suspensionNote].filter(Boolean).join("\n"),
      },
    });
    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  const scheduleId = optionalText(formData, "scheduleId");
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function cancelWorkOrderOpening(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  let equipmentId: string | null = null;
  let scheduleIdForRevalidate: string | null = null;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || !["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED"].includes(workOrder.status)) return;

    equipmentId = workOrder.equipmentId;
    scheduleIdForRevalidate = workOrder.scheduleId;
    const note = auditNote("Abertura da OP cancelada", user.name, optionalText(formData, "cancelNotes"));

    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "CANCELED",
        scheduleId: null,
        startedAt: null,
        pausedAt: null,
        closedAt: null,
        validatedAt: null,
        lastResumedAt: null,
        totalWorkSeconds: 0,
        notes: [workOrder.notes, note].filter(Boolean).join("\n"),
      },
    });

    if (workOrder.scheduleId) {
      await tx.maintenanceSchedule.update({
        where: { id: workOrder.scheduleId },
        data: { status: "SCHEDULED" },
      });
    }

    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  revalidatePath("/equipamentos");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  const scheduleId = optionalText(formData, "scheduleId") ?? scheduleIdForRevalidate;
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function reopenWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  let equipmentId: string | null = null;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || !["DONE", "VALIDATED"].includes(workOrder.status)) return;

    equipmentId = workOrder.equipmentId;
    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "OPEN",
        closedAt: null,
        validatedAt: null,
        pausedAt: null,
        lastResumedAt: null,
        notes: [workOrder.notes, auditNote("OP reaberta", user.name, optionalText(formData, "reopenNotes"))].filter(Boolean).join("\n"),
      },
    });

    if (workOrder.scheduleId) {
      await tx.maintenanceSchedule.update({
        where: { id: workOrder.scheduleId },
        data: { status: "SCHEDULED" },
      });
    }

    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  revalidatePath("/equipamentos");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  const scheduleId = optionalText(formData, "scheduleId");
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function updateWorkOrderTiming(formData: FormData) {
  const user = await requireCanManage();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  const openedAt = optionalDateTime(formData, "openedAt");
  const startedAt = optionalDateTime(formData, "startedAt");
  const pausedAt = optionalDateTime(formData, "pausedAt");
  const closedAt = optionalDateTime(formData, "closedAt");
  const validatedAt = optionalDateTime(formData, "validatedAt");
  const hours = Number.parseInt(optionalText(formData, "durationHours") ?? "0", 10);
  const minutes = Number.parseInt(optionalText(formData, "durationMinutes") ?? "0", 10);
  const enteredSeconds = Math.max((Number.isFinite(hours) ? hours : 0) * 3600 + (Number.isFinite(minutes) ? minutes : 0) * 60, 0);
  const manualHourlyRate = decimalNumber(optionalText(formData, "hourlyRate") ?? "");
  const hourlyRate = Number.isFinite(manualHourlyRate) && manualHourlyRate > 0 ? manualHourlyRate : Number(user.hourlyRate ?? 0);
  const correctionNotes = optionalText(formData, "correctionNotes");

  let equipmentId: string | null = null;
  let scheduleIdForRevalidate: string | null = null;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({
      where: { id: workOrderId },
      include: {
        maintenanceLog: true,
        consumableMovements: {
          where: { type: "SAIDA_OP" },
          include: { consumable: true },
        },
      },
    });
    if (!workOrder) return;

    equipmentId = workOrder.equipmentId;
    scheduleIdForRevalidate = workOrder.scheduleId;
    const consumableCost = workOrder.consumableMovements.reduce(
      (sum, movement) => sum + Number(movement.quantity ?? 0) * Number(movement.consumable.unitCost ?? 0),
      0,
    );
    const durationChanged = enteredSeconds !== Math.floor(workOrder.totalWorkSeconds / 60) * 60;
    const totalWorkSeconds = durationChanged ? enteredSeconds : workOrder.totalWorkSeconds;
    const recalculateCost = durationChanged || manualHourlyRate > 0;
    const laborCost = Number(((totalWorkSeconds / 3600) * hourlyRate).toFixed(2));
    const totalCost = Number((laborCost + consumableCost).toFixed(2));
    const costNote = recalculateCost ? [
      `Tempo OP corrigido: ${durationNote(totalWorkSeconds)}`,
      `Custo/hora aplicado: ${hourlyRate.toFixed(2)} EUR`,
      `Mao de obra corrigida: ${laborCost.toFixed(2)} EUR`,
      `Consumiveis: ${consumableCost.toFixed(2)} EUR`,
      `Total corrigido: ${totalCost.toFixed(2)} EUR`,
    ].join("\n") : "";

    const previous = [
      `aberta=${workOrder.openedAt.toISOString()}`,
      `iniciada=${workOrder.startedAt?.toISOString() ?? "sem data"}`,
      `pausada=${workOrder.pausedAt?.toISOString() ?? "sem data"}`,
      `fechada=${workOrder.closedAt?.toISOString() ?? "sem data"}`,
      `validada=${workOrder.validatedAt?.toISOString() ?? "sem data"}`,
      `tempo=${durationNote(workOrder.totalWorkSeconds)}`,
    ].join("; ");
    const next = [
      `aberta=${openedAt?.toISOString() ?? "sem data"}`,
      `iniciada=${startedAt?.toISOString() ?? "sem data"}`,
      `pausada=${pausedAt?.toISOString() ?? "sem data"}`,
      `fechada=${closedAt?.toISOString() ?? "sem data"}`,
      `validada=${validatedAt?.toISOString() ?? "sem data"}`,
      `tempo=${durationNote(totalWorkSeconds)}`,
    ].join("; ");

    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        openedAt: openedAt ?? workOrder.openedAt,
        startedAt,
        pausedAt,
        closedAt,
        validatedAt,
        lastResumedAt: workOrder.status === "IN_PROGRESS" ? startedAt ?? workOrder.lastResumedAt : null,
        totalWorkSeconds,
        notes: [
          workOrder.notes,
          auditNote("Correcao manual de datas/tempo/custo da OP", user.name, `${previous} -> ${next}. ${correctionNotes ?? ""}\n${costNote}`),
        ].filter(Boolean).join("\n"),
      },
    });

    if (workOrder.maintenanceLog) {
      await tx.maintenanceLog.update({
        where: { id: workOrder.maintenanceLog.id },
        data: {
          date: startedAt ?? openedAt ?? workOrder.maintenanceLog.date,
          cost: recalculateCost ? totalCost.toFixed(2) : undefined,
          notes: [
            workOrder.maintenanceLog.notes,
            auditNote("Correcao manual de datas/tempo/custo da OP", user.name, `${previous} -> ${next}. ${correctionNotes ?? ""}\n${costNote}`),
          ].filter(Boolean).join("\n"),
        },
      });
    }

    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  revalidatePath("/equipamentos");
  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);
  const scheduleId = optionalText(formData, "scheduleId") ?? scheduleIdForRevalidate;
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function pauseWorkOrder(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || workOrder.status !== "IN_PROGRESS") return;

    const now = new Date();
    const activeSeconds = elapsedSeconds(workOrder.lastResumedAt ?? workOrder.startedAt, now);
    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "PAUSED",
        pausedAt: now,
        lastResumedAt: null,
        totalWorkSeconds: workOrder.totalWorkSeconds + activeSeconds,
      },
    });
    await refreshEquipmentMaintenanceStatus(tx, workOrder.equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  const scheduleId = optionalText(formData, "scheduleId");
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function updateWorkOrderSupplier(formData: FormData) {
  const user = await requireCanManage();
  const id = text(formData, "workOrderId");
  const supplier = optionalText(formData, "supplier");
  if (!id || (supplier && supplier.length > 200)) return;
  const order = await getPrisma().$transaction(async (tx) => {
    const current = await tx.workOrder.findUnique({ where: { id } });
    if (!current || current.type !== "EXTERNAL") return null;
    const updated = await tx.workOrder.update({ where: { id }, data: {
      supplier,
      notes: [current.notes, auditNote("Prestador de serviços corrigido", user.name,
        `${current.supplier ?? "Não indicado"} -> ${supplier ?? "Não indicado"}`)].filter(Boolean).join("\n"),
    } });
    if (current.scheduleId) await tx.maintenanceSchedule.update({
      where: { id: current.scheduleId }, data: { supplier },
    });
    if (current.maintenanceLogId) await tx.maintenanceLog.update({
      where: { id: current.maintenanceLogId }, data: { supplier },
    });
    return updated;
  });
  if (!order) return;
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${id}`);
  if (order.scheduleId) revalidatePath(`/manutencao/${order.scheduleId}`);
  revalidatePath(`/equipamentos/${order.equipmentId}`);
  revalidatePath("/analises");
}

export async function completeWorkOrder(formData: FormData) {
  const user = await requireCanWrite();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  const equipmentId = text(formData, "equipmentId");
  const templateId = optionalText(formData, "templateId");
  const itemIds = formData.getAll("itemId").filter((value): value is string => typeof value === "string");

  if (!workOrderId || !equipmentId) return;

  let scheduleIdForRevalidate: string | null = null;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || !["OPEN", "IN_PROGRESS", "PAUSED"].includes(workOrder.status)) return;

    scheduleIdForRevalidate = workOrder.scheduleId;
    const performedAt = workOrder.startedAt ?? new Date();
    const completionMoment = workOrder.closedAt ?? new Date();
    const totalWorkSeconds =
      workOrder.totalWorkSeconds +
      (workOrder.status === "IN_PROGRESS" ? elapsedSeconds(workOrder.lastResumedAt ?? workOrder.startedAt, completionMoment) : 0);
    const laborCost = Number(((totalWorkSeconds / 3600) * Number(user.hourlyRate ?? 0)).toFixed(2));
    const consumableCost = await consumeWorkOrderConsumables(tx, workOrder, formData, user.id);
    const totalCost = Number((laborCost + consumableCost).toFixed(2));
    const costNotes = [
      optionalText(formData, "notes"),
      `Tempo OP: ${durationNote(totalWorkSeconds)}`,
      `Mao de obra: ${laborCost.toFixed(2)} EUR`,
      `Consumiveis: ${consumableCost.toFixed(2)} EUR`,
      `Total: ${totalCost.toFixed(2)} EUR`,
    ].filter(Boolean).join("\n");

    const checklistRecord =
      templateId && itemIds.length > 0
        ? await tx.internalMaintenanceRecord.create({
            data: {
              equipmentId,
              templateId,
              documentNo: workOrder.number,
              year: performedAt.getFullYear(),
              month: performedAt.getMonth() + 1,
              performedAt,
              responsible: workOrder.performedBy ?? user.name,
              result: optionalText(formData, "result"),
              notes: costNotes,
              responses: {
                create: itemIds.map((itemId) => ({
                  itemId,
                  status: enumValue(formData, `status_${itemId}`, checklistResponseStatuses, "OK"),
                  obs: optionalText(formData, `obs_${itemId}`),
                  photos: optionalText(formData, `photoUrl_${itemId}`)
                    ? {
                        create: {
                          fileUrl: text(formData, `photoUrl_${itemId}`),
                          fileName: optionalText(formData, `photoName_${itemId}`),
                          caption: optionalText(formData, `photoCaption_${itemId}`),
                        },
                      }
                    : undefined,
                })),
              },
            },
          })
        : null;

    const maintenanceLog = await tx.maintenanceLog.create({
      data: {
        title: workOrder.title,
        description: optionalText(formData, "actionsDone") || "Ordem de servico executada.",
        type: workOrder.type,
        date: performedAt,
        supplier: workOrder.type === "EXTERNAL" ? workOrder.supplier : workOrder.performedBy ?? user.name,
        performedBy: workOrder.performedBy ?? user.name,
        cost: totalCost.toFixed(2),
        notes: costNotes,
        equipmentId,
      },
    });

    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "DONE",
        closedAt: completionMoment,
        pausedAt: null,
        lastResumedAt: null,
        totalWorkSeconds,
        performedBy: workOrder.performedBy ?? user.name,
        actionsDone: optionalText(formData, "actionsDone"),
        result: optionalText(formData, "result"),
        notes: costNotes,
        checklistRecordId: checklistRecord?.id,
        maintenanceLogId: maintenanceLog.id,
      },
    });

    const documentUrl = optionalText(formData, "documentUrl");
    if (documentUrl) {
      await tx.document.create({
        data: {
          title: `Documento ${workOrder.number}`,
          type: "OTHER",
          fileUrl: documentUrl,
          notes: optionalText(formData, "documentNotes"),
          equipmentId,
          maintenanceLogId: maintenanceLog.id,
          workOrderId,
        },
      });
    }

    const extraDocumentUrl = optionalText(formData, "extraDocumentUrl");
    if (extraDocumentUrl) {
      await tx.document.create({
        data: {
          title: `Anexo ${workOrder.number}`,
          type: "OTHER",
          fileUrl: extraDocumentUrl,
          notes: optionalText(formData, "documentNotes"),
          equipmentId,
          maintenanceLogId: maintenanceLog.id,
          workOrderId,
        },
      });
    }

    if (workOrder.scheduleId) {
      await tx.maintenanceSchedule.update({
        where: { id: workOrder.scheduleId },
        data: { status: "DONE" },
      });
      await createNextMaintenanceSchedule(tx, workOrder.scheduleId);
    }

    await refreshEquipmentMaintenanceStatus(tx, equipmentId);
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  if (scheduleIdForRevalidate) revalidatePath(`/manutencao/${scheduleIdForRevalidate}`);
  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath("/inventario");
}

export async function validateWorkOrder(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const workOrderId = text(formData, "workOrderId");
  if (!workOrderId) return;

  let equipmentId: string | null = null;

  await prisma.$transaction(async (tx) => {
    const workOrder = await tx.workOrder.findUnique({ where: { id: workOrderId } });
    if (!workOrder || workOrder.status !== "DONE") return;

    equipmentId = workOrder.equipmentId;

    await tx.workOrder.update({
      where: { id: workOrderId },
      data: {
        status: "VALIDATED",
        validatedAt: new Date(),
      },
    });

    await createNextMaintenanceSchedule(tx, workOrder.scheduleId);

    await tx.equipment.update({
      where: { id: workOrder.equipmentId },
      data: {
        status: String(workOrder.result || "").toLowerCase() === "reprovado" ? "INACTIVE" : "ACTIVE",
      },
    });
  });

  revalidatePath("/");
  revalidatePath("/manutencao");
  revalidatePath("/manutencao/ops");
  revalidatePath(`/manutencao/ops/${workOrderId}`);
  revalidatePath("/equipamentos");

  if (equipmentId) revalidatePath(`/equipamentos/${equipmentId}`);

  const scheduleId = optionalText(formData, "scheduleId");
  if (scheduleId) revalidatePath(`/manutencao/${scheduleId}`);
}

export async function createCalibrationLog(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const equipmentId = optionalText(formData, "equipmentId");

  if (!equipmentId) {
    return;
  }

  const calibration = await prisma.$transaction(async (tx) => {
    await tx.calibrationLog.updateMany({
      where: { equipmentId },
      data: { active: false },
    });

    return tx.calibrationLog.create({
      data: {
        title: text(formData, "title") || "Calibracao",
        certificateNo: optionalText(formData, "certificateNo"),
        calibrationDate: optionalDate(formData, "calibrationDate") ?? new Date(),
        nextDueDate: optionalDate(formData, "nextDueDate"),
        result: optionalText(formData, "result"),
        approved: text(formData, "approved") !== "false",
        active: true,
        notes: optionalText(formData, "notes"),
        equipmentId,
      },
    });
  });

  const certificateUrl = optionalText(formData, "certificateUrl");
  if (certificateUrl) {
    await prisma.document.create({
      data: {
        title: optionalText(formData, "certificateTitle") ?? `Certificado ${calibration.certificateNo ?? calibration.title}`,
        type: "CERTIFICATE",
        fileUrl: certificateUrl,
        fileName: optionalText(formData, "certificateFileName"),
        equipmentId,
        calibrationLogId: calibration.id,
      },
    });
  }

  revalidatePath("/");
  revalidatePath("/calibracao");
  revalidatePath(`/equipamentos/${equipmentId}`);
}

export async function updateCalibrationLog(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  const active = text(formData, "active") !== "false";
  const calibration = await prisma.$transaction(async (tx) => {
    const current = await tx.calibrationLog.findUnique({ where: { id }, select: { equipmentId: true } });
    if (!current) return null;

    if (active) {
      await tx.calibrationLog.updateMany({
        where: { equipmentId: current.equipmentId, id: { not: id } },
        data: { active: false },
      });
    }

    return tx.calibrationLog.update({
      where: { id },
      data: {
        title: text(formData, "title") || "Calibracao",
        certificateNo: optionalText(formData, "certificateNo"),
        calibrationDate: optionalDate(formData, "calibrationDate") ?? new Date(),
        nextDueDate: optionalDate(formData, "nextDueDate"),
        result: optionalText(formData, "result"),
        approved: text(formData, "approved") !== "false",
        active,
        notes: optionalText(formData, "notes"),
      },
    });
  });

  if (!calibration) return;

  const certificateUrl = optionalText(formData, "certificateUrl");
  if (certificateUrl) {
    const existing = await prisma.document.findFirst({
      where: { calibrationLogId: id, type: "CERTIFICATE" },
    });
    const data = {
      title: optionalText(formData, "certificateTitle") ?? `Certificado ${calibration.certificateNo ?? calibration.title}`,
      type: "CERTIFICATE" as const,
      fileUrl: certificateUrl,
      fileName: optionalText(formData, "certificateFileName"),
      equipmentId: calibration.equipmentId,
      calibrationLogId: id,
    };
    if (existing) {
      await prisma.document.update({ where: { id: existing.id }, data });
    } else {
      await prisma.document.create({ data });
    }
  }

  revalidatePath("/");
  revalidatePath("/calibracao");
  revalidatePath(`/equipamentos/${calibration.equipmentId}`);
}
export async function importEquipmentCsv(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const rows = csvRows(await uploadedText(formData, "file"));

  for (const row of rows) {
    const name = row.nome || row.name;
    if (!name) continue;
    const code = String(row.codigo_interno || row.code || `IMPORT-${name}`).trim().toUpperCase();

    await prisma.equipment.upsert({
      where: { code },
      update: {
        name,
        category: row.categoria || "Geral",
        brand: row.marca || row.brand || null,
        model: row.modelo || row.model || null,
        serialNumber: row.numero_serie || null,
        supplier: row.fornecedor || null,
        location: row.localizacao || null,
        responsibleDepartment: row.departamento || null,
        isMeasurementMonitoring: ["sim", "true", "1"].includes(String(row.medicao_monitorizacao || "").toLowerCase()),
        regulatoryRequirements: ["sim", "true", "1"].includes(String(row.requisitos_regulamentares || row.regulatory_requirements || "").toLowerCase()),
        regulatoryDetails: row.quais_requisitos || row.regulatory_details || null,
        purchaseDate: row.data_aquisicao ? new Date(row.data_aquisicao) : null,
        status: "ACTIVE",
      },
      create: {
        name,
        code,
        category: row.categoria || "Geral",
        brand: row.marca || row.brand || null,
        model: row.modelo || row.model || null,
        serialNumber: row.numero_serie || null,
        supplier: row.fornecedor || null,
        location: row.localizacao || null,
        responsibleDepartment: row.departamento || null,
        isMeasurementMonitoring: ["sim", "true", "1"].includes(String(row.medicao_monitorizacao || "").toLowerCase()),
        regulatoryRequirements: ["sim", "true", "1"].includes(String(row.requisitos_regulamentares || row.regulatory_requirements || "").toLowerCase()),
        regulatoryDetails: row.quais_requisitos || row.regulatory_details || null,
        purchaseDate: row.data_aquisicao ? new Date(row.data_aquisicao) : null,
        status: "ACTIVE",
      },
    });
  }

  revalidatePath("/equipamentos");
  revalidatePath("/calibracao");
}

export async function importConsumablesCsv(formData: FormData) {
  const user = await requireCanManage();
  const prisma = getPrisma();
  const rows = csvRows(await uploadedText(formData, "file"));

  for (const row of rows) {
    const name = row.nome || row.name;
    if (!name) continue;

    const equipment = row.codigo_equipamento
      ? await prisma.equipment.findFirst({ where: { code: row.codigo_equipamento } })
      : null;

    await prisma.consumable.create({
      data: {
        name,
        category: row.categoria || "Consumivel",
        productType: parseProductType(row.tipo_produto),
        unit: row.unidade_stock || row.unidade || "un",
        currentStock: (row.stock_atual || "0").replace(",", "."),
        movements: Number((row.stock_atual || "0").replace(",", ".")) > 0 ? { create: { type: "ENTRADA_INICIAL", quantity: row.stock_atual.replace(",", "."), reason: "Stock inicial importado por CSV", userId: user.id } } : undefined,
        minimumStock: row.stock_minimo || "0",
        unitCost: (row.custo_unitario || row.unit_cost || "0").replace(",", "."),
        packageQuantity: row.quantidade_por_embalagem ? row.quantidade_por_embalagem.replace(",", ".") : null,
        packageUnit: row.unidade_tecnica || row.unidade_conteudo || null,
        folderUrl: row.link_pasta || row.pasta || null,
        location: row.localizacao || null,
        shelfZone: row.zona_estante || row.zona || row.estante || null,
        supplier: row.fornecedor || null,
        notes: row.notas || null,
        equipmentId: equipment?.id,
      },
    });
  }

  revalidatePath("/inventario");
}

export async function importCalibrationsCsv(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const rows = csvRows(await uploadedText(formData, "file"));

  for (const row of rows) {
    const equipment = await prisma.equipment.findFirst({
      where: {
        OR: [
          { code: row.codigo_equipamento || "" },
          { name: row.equipamento || "" },
        ],
      },
    });
    if (!equipment) continue;

    await prisma.$transaction(async (tx) => {
      await tx.calibrationLog.updateMany({
        where: { equipmentId: equipment.id },
        data: { active: false },
      });

      await tx.calibrationLog.create({
        data: {
          equipmentId: equipment.id,
          title: row.descricao || row.titulo || "Calibracao",
          certificateNo: row.numero_certificado || null,
          calibrationDate: row.data_calibracao ? new Date(row.data_calibracao) : new Date(),
          nextDueDate: row.proxima_validade ? new Date(row.proxima_validade) : null,
          result: row.resultado || null,
          approved: !["nao", "false", "0"].includes(String(row.aprovado || "sim").toLowerCase()),
          active: true,
          notes: row.notas || null,
          documents: row.link_certificado
            ? {
                create: {
                  title: row.nome_ficheiro || `Certificado ${row.numero_certificado || row.descricao || equipment.name}`,
                  type: "CERTIFICATE",
                  fileUrl: row.link_certificado,
                  fileName: row.nome_ficheiro || null,
                  equipmentId: equipment.id,
                },
              }
            : undefined,
        },
      });
    });
  }

  revalidatePath("/calibracao");
}

export async function createDocument(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();

  await prisma.document.create({
    data: {
      title: text(formData, "title"),
      type: enumValue(formData, "type", documentTypes, "OTHER"),
      fileUrl: optionalText(formData, "fileUrl"),
      fileName: optionalText(formData, "fileName"),
      expiryDate: optionalDate(formData, "expiryDate"),
      notes: optionalText(formData, "notes"),
      equipmentId: optionalText(formData, "equipmentId"),
    },
  });

  revalidatePath("/");
  revalidatePath("/documentos");
}

export async function createUser(formData: FormData) {
  await requireCanAdmin();
  const prisma = getPrisma();
  const password = temporaryPassword;
  const role = enumValue(formData, "role", userRoles, "USER");
  if (isCommunicationOnlyRole(role) && formData.get("productionCoordinator") === "true") {
    redirect("/acessos?erro=" + encodeURIComponent("Este perfil não pode ser coordenador de produção."));
  }
  if (formData.get("qualityExecutor") === "true" && role !== "SGQ") {
    redirect("/acessos?erro=" + encodeURIComponent("Para executar CQ, seleciona o perfil SGQ."));
  }
  const username = role === "TICKET" ? loginName(formData) : role === "BASIC" ? optionalText(formData, "username")?.toLowerCase().replace(/\s+/g, ".") || null : optionalText(formData, "username");
  const email = role === "TICKET"
    ? `${username || `posto-${Date.now()}`}@ticket.local`
    : text(formData, "email").toLowerCase();
  const equipmentIds = formData.getAll("ticketEquipmentId").filter((value): value is string => typeof value === "string" && value.length > 0);

  if (role === "TICKET" && !username) {
    redirect("/acessos?erro=Define%20um%20utilizador%20para%20o%20posto%20de%20ticket.");
  }
  if (role === "BASIC" && !username && !email) {
    redirect("/acessos?erro=" + encodeURIComponent("Define um utilizador ou email para o perfil Utilizador base."));
  }

  if (username) {
    const duplicate = await prisma.user.findFirst({ where: { username: { equals: username, mode: "insensitive" } }, select: { id: true } });
    if (duplicate) {
      redirect(`/acessos?erro=${encodeURIComponent(`O utilizador "${username}" já existe. Usa outro nome de utilizador.`)}`);
    }
  }

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: text(formData, "name"),
        username,
        email,
        password: hashPassword(password),
        mustChangePassword: true,
        cleaningVerifier: !isCommunicationOnlyRole(role) && formData.get("cleaningVerifier") === "true",
        productionCoordinator: formData.get("productionCoordinator") === "true",
        qualityExecutor: role === "SGQ" && formData.get("qualityExecutor") === "true",
        pin: null,
        hourlyRate: decimal(formData, "hourlyRate"),
        notifyStartTime: text(formData, "notifyStartTime") || "08:00",
        notifyEndTime: text(formData, "notifyEndTime") || "18:00",
        notifyDays: formData.getAll("notifyDay").filter((value): value is string => typeof value === "string").join(",") || "1,2,3,4,5",
        telegramChatId: optionalText(formData, "telegramChatId"),
        telegramEnabled: text(formData, "telegramEnabled") !== "false",
        role,
        active: text(formData, "active") !== "false",
      },
    });

    if (equipmentIds.length > 0) {
      await tx.ticketEquipmentAccess.createMany({
        data: equipmentIds.map((equipmentId) => ({ userId: user.id, equipmentId })),
        skipDuplicates: true,
      });
    }
  });

  revalidatePath("/acessos");
}

export async function updateUser(formData: FormData) {
  await requireCanAdmin();
  const prisma = getPrisma();
  const id = text(formData, "id");

  const role = enumValue(formData, "role", userRoles, "USER");
  if (isCommunicationOnlyRole(role) && formData.get("productionCoordinator") === "true") {
    redirect("/acessos?erro=" + encodeURIComponent("Este perfil não pode ser coordenador de produção."));
  }
  if (formData.get("qualityExecutor") === "true" && role !== "SGQ") {
    redirect("/acessos?erro=" + encodeURIComponent("Para executar CQ, seleciona o perfil SGQ."));
  }
  const username = role === "TICKET" ? loginName(formData) : role === "BASIC" ? optionalText(formData, "username")?.toLowerCase().replace(/\s+/g, ".") || null : optionalText(formData, "username");
  const email = role === "TICKET" ? `${username || id}@ticket.local` : text(formData, "email").toLowerCase();
  const equipmentIds = formData.getAll("ticketEquipmentId").filter((value): value is string => typeof value === "string" && value.length > 0);

  if (!id) return;

  const currentUser = await prisma.user.findUnique({
    where: { id },
    select: { username: true },
  });

  const finalUsername = role === "BASIC" ? (username || currentUser?.username)?.toLowerCase().replace(/\s+/g, ".") || null : username || currentUser?.username || null;
  if (role === "BASIC" && !finalUsername && !email) {
    redirect("/acessos?erro=" + encodeURIComponent("Define um utilizador ou email para o perfil Utilizador base."));
  }

  if (role === "TICKET" && !finalUsername) {
    redirect("/acessos?erro=Define%20um%20utilizador%20para%20o%20posto%20de%20ticket.");
  }

  if (finalUsername) {
    const duplicate = await prisma.user.findFirst({
      where: {
        username: { equals: finalUsername, mode: "insensitive" },
        NOT: { id },
      },
      select: { id: true },
    });
    if (duplicate) {
      redirect(`/acessos?erro=${encodeURIComponent(`O utilizador "${finalUsername}" já existe. Usa outro nome de utilizador.`)}`);
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        name: text(formData, "name"),
        username: finalUsername,
        email,
        cleaningVerifier: !isCommunicationOnlyRole(role) && formData.get("cleaningVerifier") === "true",
        productionCoordinator: formData.get("productionCoordinator") === "true",
        qualityExecutor: role === "SGQ" && formData.get("qualityExecutor") === "true",

        ...(role === "TICKET" ? { pin: null } : {}),
        hourlyRate: decimal(formData, "hourlyRate"),
        notifyStartTime: text(formData, "notifyStartTime") || "08:00",
        notifyEndTime: text(formData, "notifyEndTime") || "18:00",
        notifyDays: formData.getAll("notifyDay").filter((value): value is string => typeof value === "string").join(",") || "1,2,3,4,5",
        telegramChatId: optionalText(formData, "telegramChatId"),
        telegramEnabled: text(formData, "telegramEnabled") !== "false",
        role,
        active: text(formData, "active") !== "false",
      },
    });

    await tx.ticketEquipmentAccess.deleteMany({ where: { userId: id } });
    if (equipmentIds.length > 0) {
      await tx.ticketEquipmentAccess.createMany({
        data: equipmentIds.map((equipmentId) => ({ userId: id, equipmentId })),
        skipDuplicates: true,
      });
    }
  });

  revalidatePath("/acessos");
}

export async function deleteUser(formData: FormData) {
  await requireCanAdmin();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.user.delete({ where: { id } });
  revalidatePath("/acessos");
}

export async function createVacation(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const userId = optionalText(formData, "userId");
  const startDate = optionalDate(formData, "startDate");
  const endDate = optionalDate(formData, "endDate");
  const employeeName = text(formData, "employeeName");

  if (!employeeName || !startDate || !endDate) return;

  await prisma.vacation.create({
    data: {
      employeeName,
      userId,
      startDate,
      endDate,
      days: decimal(formData, "days"),
      absenceHours: decimal(formData, "absenceHours"),
      bankHoursUsed: decimal(formData, "bankHoursUsed"),
      status: text(formData, "status") || "PLANNED",
      color: optionalText(formData, "color") ?? "#14b8a6",
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/ferias");
}

export async function updateVacation(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const startDate = optionalDate(formData, "startDate");
  const endDate = optionalDate(formData, "endDate");
  const employeeName = text(formData, "employeeName");

  if (!id || !employeeName || !startDate || !endDate) return;

  await prisma.vacation.update({
    where: { id },
    data: {
      employeeName,
      userId: optionalText(formData, "userId"),
      startDate,
      endDate,
      days: decimal(formData, "days"),
      absenceHours: decimal(formData, "absenceHours"),
      bankHoursUsed: decimal(formData, "bankHoursUsed"),
      status: text(formData, "status") || "PLANNED",
      color: optionalText(formData, "color") ?? "#14b8a6",
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/ferias");
}

export async function deleteVacation(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  if (!id) return;

  await prisma.vacation.delete({ where: { id } });
  revalidatePath("/ferias");
}

export async function importEnvironmentalReport(formData: FormData) {
  await requireCanSgq();
  const files = [
    ...formData.getAll("files"),
    ...formData.getAll("file"),
  ].filter((file): file is File => file instanceof File && file.size > 0);

  if (files.length === 0) return;

  let imported = 0;
  let duplicates = 0;
  let empty = 0;
  let invalid = 0;

  for (const file of files) {
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await importEnvironmentalWorkbook({
        buffer,
        fileName: file.name,
        source: "MANUAL",
      });

      if (result.status === "imported") imported += 1;
      if (result.status === "duplicate") duplicates += 1;
      if (result.status === "empty") empty += 1;
      if (result.status === "invalid") invalid += 1;
    } catch (error) {
      if (isDatabaseSizeLimitError(error)) {
        redirect(
          `/ambiental?importError=db_limit&imported=${imported}&duplicates=${duplicates}&empty=${empty}&invalid=${invalid}`,
        );
      }

      invalid += 1;
      console.error(`Falha ao importar relatorio ambiental manual (${file.name}):`, error);
    }
  }

  revalidatePath("/ambiental");
  redirect(`/ambiental?imported=${imported}&duplicates=${duplicates}&empty=${empty}&invalid=${invalid}`);
}

type ParsedEnvironmentalReportPayload = {
  fileName?: string;
  relativePath?: string;
  fileHash?: string;
  sourceModifiedAt?: string | null;
  readings?: ParsedEnvironmentalReadingPayload[];
};

type ParsedEnvironmentalReadingPayload = Omit<ParsedEnvironmentalReading, "timestamp"> & { timestamp: string };

function parsedEnvironmentalDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function validParsedEnvironmentalReading(reading: ParsedEnvironmentalReadingPayload): reading is ParsedEnvironmentalReadingPayload {
  const timestamp = new Date(reading.timestamp);

  return (
    !Number.isNaN(timestamp.getTime()) &&
    ["TEMPERATURE", "HUMIDITY", "PRESSURE"].includes(reading.type) &&
    ["OK", "ALERT", "ACTION"].includes(reading.status) &&
    typeof reading.sensor === "string" &&
    reading.sensor.trim().length > 0 &&
    typeof reading.zone === "string" &&
    reading.zone.trim().length > 0 &&
    typeof reading.value === "string" &&
    Number.isFinite(Number(reading.value))
  );
}

export async function importEnvironmentalParsedReports(reports: ParsedEnvironmentalReportPayload[]) {
  await requireCanSgq();

  let imported = 0;
  let duplicates = 0;
  let empty = 0;
  let invalid = 0;
  let readings = 0;
  const results: Array<{ fileName: string; status: string; readingsCount: number; error?: string }> = [];

  for (const report of reports.slice(0, 25)) {
    const fileName = report.fileName?.trim() || "Relatório ambiental";
    const hash = report.fileHash?.trim();

    if (!hash) {
      invalid += 1;
      results.push({ fileName, status: "invalid", readingsCount: 0, error: "Ficheiro sem assinatura." });
      continue;
    }

    const parsedReadings = (report.readings ?? [])
      .filter(validParsedEnvironmentalReading)
      .map((reading) => ({
        ...reading,
        timestamp: new Date(reading.timestamp),
        hour: reading.hour || new Date(reading.timestamp).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", hour12: false }),
        sensor: reading.sensor.trim(),
        zone: reading.zone.trim(),
        value: Number(reading.value).toFixed(2),
      }));

    try {
      const result = await saveEnvironmentalImport({
        fileName,
        fileHash: hash,
        source: "LOCAL_FOLDER",
        sourceUrl: report.relativePath ? `local-folder:${report.relativePath}` : null,
        sourceModifiedAt: parsedEnvironmentalDate(report.sourceModifiedAt),
        readings: parsedReadings,
      });

      if (result.status === "imported") imported += 1;
      if (result.status === "duplicate") duplicates += 1;
      if (result.status === "empty") empty += 1;
      if (result.status === "invalid") invalid += 1;
      readings += result.status === "imported" ? result.readingsCount : 0;
      results.push({ fileName, status: result.status, readingsCount: result.readingsCount, error: result.error });
    } catch (error) {
      invalid += 1;
      const message = error instanceof Error ? error.message : "Erro desconhecido.";
      console.error(`Falha ao importar relatorio ambiental da pasta (${fileName}):`, error);
      results.push({ fileName, status: "invalid", readingsCount: 0, error: message });
    }
  }

  revalidatePath("/ambiental");

  return {
    imported,
    duplicates,
    empty,
    invalid,
    readings,
    results,
  };
}

export async function syncEnvironmentalFolder() {
  await requireCanSgq();
  const prisma = getPrisma();
  const settings = await prisma.environmentalSettings.findUnique({ where: { id: "default" } });
  const sharePointFolder = settings?.sharePointFolderUrl || process.env.SHAREPOINT_FOLDER_URL || process.env.ONEDRIVE_FOLDER_URL;
  const googleFolder = settings?.googleDriveFolderId || settings?.googleDriveFolderUrl || process.env.GOOGLE_DRIVE_FOLDER_ID || process.env.GOOGLE_DRIVE_FOLDER_URL;
  const folder = sharePointFolder || googleFolder;

  if (!folder) {
    redirect("/ambiental?folderError=missing");
  }

  try {
    const result = sharePointFolder
      ? await importMicrosoftEnvironmentalReports(sharePointFolder, { limit: 25 })
      : await importGoogleDriveEnvironmentalReports(googleFolder ?? folder, { limit: 25 });
    revalidatePath("/ambiental");
    redirect(
      `/ambiental?folderSync=1&checked=${result.checked}&processed=${result.processed}&imported=${result.imported}&duplicates=${result.duplicates}&invalid=${result.invalid}&skipped=${result.skippedAlreadyImported}&remaining=${result.remaining}`,
    );
  } catch (error) {
    if (isDatabaseSizeLimitError(error)) {
      redirect("/ambiental?importError=db_limit");
    }

    const message = error instanceof Error ? error.message : "Erro desconhecido.";
    console.error("Falha ao sincronizar pasta ambiental:", error);
    redirect(`/ambiental?folderError=${encodeURIComponent(message)}`);
  }
}

export async function deleteEnvironmentalImport(formData: FormData) {
  await requireCanSgq();

  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) return;

  await prisma.environmentalReading.deleteMany({
    where: { importId: id },
  });

  await prisma.environmentalImport.delete({
    where: { id },
  });

  revalidatePath("/ambiental");
}

export async function updateEnvironmentalSettings(formData: FormData) {
  await requireCanSgq();
  const prisma = getPrisma();
  const existing = await prisma.environmentalSettings.findUnique({ where: { id: "default" } });
  const alertStartTime = text(formData, "alertStartTime") || existing?.alertStartTime || "06:00";
  const alertEndTime = text(formData, "alertEndTime") || existing?.alertEndTime || "22:00";
  const includeSaturday = formData.has("includeSaturday")
    ? formData.get("includeSaturday") === "on"
    : existing?.includeSaturday ?? false;
  const includeSunday = formData.has("includeSunday")
    ? formData.get("includeSunday") === "on"
    : existing?.includeSunday ?? false;
  const folderWasProvided = formData.has("environmentalFolderUrl");
  const folderInput = folderWasProvided ? optionalText(formData, "environmentalFolderUrl") : null;
  const lowerFolderInput = folderInput?.toLowerCase() ?? "";
  const isSharePointFolder = Boolean(folderInput && (lowerFolderInput.includes("sharepoint.com") || lowerFolderInput.includes("onedrive")));
  const isGoogleDriveFolder = Boolean(folderInput && (lowerFolderInput.includes("drive.google.com") || !folderInput.startsWith("http")));
  const googleDriveFolderIsUrl = Boolean(folderInput?.startsWith("http"));

  await prisma.environmentalSettings.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      alertStartTime,
      alertEndTime,
      includeSaturday,
      includeSunday,
      sharePointFolderUrl: isSharePointFolder ? folderInput : null,
      googleDriveFolderUrl: isGoogleDriveFolder && googleDriveFolderIsUrl ? folderInput : null,
      googleDriveFolderId: isGoogleDriveFolder && !googleDriveFolderIsUrl ? folderInput : null,
    },
    update: {
      alertStartTime,
      alertEndTime,
      includeSaturday,
      includeSunday,
      ...(folderWasProvided
        ? {
            sharePointFolderUrl: isSharePointFolder ? folderInput : null,
            googleDriveFolderUrl: isGoogleDriveFolder && googleDriveFolderIsUrl ? folderInput : null,
            googleDriveFolderId: isGoogleDriveFolder && !googleDriveFolderIsUrl ? folderInput : null,
          }
        : {}),
    },
  });

  revalidatePath("/ambiental");
}

export async function createVehicle(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const identifiers = {
    code: normalizedIdentifier(formData, "code"),
    plate: text(formData, "plate").toUpperCase(),
  };

  await ensureUniqueVehicleIdentifiers(prisma, identifiers, null, "/frota");

  try {
    await prisma.vehicle.create({
      data: {
        brand: text(formData, "brand"),
        model: text(formData, "model"),
        code: identifiers.code,
        plate: identifiers.plate,
        fuel: enumValue(formData, "fuel", vehicleFuels, "DIESEL"),
        year: intValue(formData, "year") || null,
        driver: optionalText(formData, "driver"),
        notes: optionalText(formData, "notes"),
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      redirectWithError("/frota", "Código ou matrícula já registados. Não é permitido duplicar viaturas.");
    }
    throw error;
  }

  revalidatePath("/frota");
}

export async function updateVehicle(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) {
    return;
  }

  const identifiers = {
    code: normalizedIdentifier(formData, "code"),
    plate: text(formData, "plate").toUpperCase(),
  };

  await ensureUniqueVehicleIdentifiers(prisma, identifiers, id, `/frota/${id}`);

  try {
    await prisma.vehicle.update({
      where: { id },
      data: {
        brand: text(formData, "brand"),
        model: text(formData, "model"),
        code: identifiers.code,
        plate: identifiers.plate,
        fuel: enumValue(formData, "fuel", vehicleFuels, "DIESEL"),
        year: intValue(formData, "year") || null,
        driver: optionalText(formData, "driver"),
        notes: optionalText(formData, "notes"),
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      redirectWithError(`/frota/${id}`, "Código ou matrícula já registados. Não é permitido duplicar viaturas.");
    }
    throw error;
  }

  revalidatePath("/frota");
  revalidatePath(`/frota/${id}`);
}

export async function deleteVehicle(formData: FormData) {
  await requireCanAdmin();
  const prisma = getPrisma();
  const id = text(formData, "id");

  if (!id) {
    return;
  }

  await prisma.vehicle.delete({ where: { id } });
  revalidatePath("/frota");
  redirect("/frota");
}

export async function createVehicleKmLog(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const vehicleId = text(formData, "vehicleId");

  if (!vehicleId) {
    return;
  }

  await prisma.vehicleKmLog.create({
    data: {
      vehicleId,
      date: optionalDate(formData, "date") ?? new Date(),
      odometer: intValue(formData, "odometer"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/");
  revalidatePath("/frota");
  revalidatePath(`/frota/${vehicleId}`);
}

function daysBetween(start: Date, end: Date) {
  const diff = Math.abs(end.getTime() - start.getTime());
  return Math.max(Math.ceil(diff / 86_400_000), 1);
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

async function estimatedVehicleDueDate(vehicleId: string, nextDueKm: number | null, manualDate: Date | null) {
  if (!nextDueKm) {
    return manualDate;
  }

  const prisma = getPrisma();
  const kmLogs = await prisma.vehicleKmLog.findMany({
    where: { vehicleId },
    orderBy: { date: "asc" },
  });

  if (kmLogs.length < 2) {
    return manualDate;
  }

  const first = kmLogs[0];
  const last = kmLogs[kmLogs.length - 1];
  const drivenKm = Math.max(last.odometer - first.odometer, 0);
  const averageKmDay = drivenKm / daysBetween(first.date, last.date);
  const remainingKm = nextDueKm - last.odometer;

  if (averageKmDay <= 0 || remainingKm <= 0) {
    return manualDate;
  }

  return addDays(last.date, Math.ceil(remainingKm / averageKmDay));
}

export async function updateVehicleKmLog(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const vehicleId = text(formData, "vehicleId");

  if (!id || !vehicleId) {
    return;
  }

  await prisma.vehicleKmLog.update({
    where: { id },
    data: {
      vehicleId,
      date: optionalDate(formData, "date") ?? new Date(),
      odometer: intValue(formData, "odometer"),
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/");
  revalidatePath("/frota");
  revalidatePath(`/frota/${vehicleId}`);
}

export async function deleteVehicleKmLog(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const vehicleId = optionalText(formData, "vehicleId");

  if (!id) {
    return;
  }

  await prisma.vehicleKmLog.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/frota");
  if (vehicleId) revalidatePath(`/frota/${vehicleId}`);
}

export async function createVehicleService(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const vehicleId = text(formData, "vehicleId");

  if (!vehicleId) {
    return;
  }

  const nextDueKm = intValue(formData, "nextDueKm") || null;
  const nextDueDate = await estimatedVehicleDueDate(vehicleId, nextDueKm, optionalDate(formData, "nextDueDate"));

  await prisma.vehicleService.create({
    data: {
      vehicleId,
      type: enumValue(formData, "type", vehicleServiceTypes, "MAINTENANCE"),
      title: text(formData, "title") || "Serviço",
      date: optionalDate(formData, "date") ?? new Date(),
      odometer: intValue(formData, "odometer") || null,
      cost: decimal(formData, "cost"),
      supplier: optionalText(formData, "supplier"),
      nextDueDate,
      nextDueKm,
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/");
  revalidatePath("/frota");
  revalidatePath(`/frota/${vehicleId}`);
}

export async function updateVehicleService(formData: FormData) {
  await requireCanWrite();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const vehicleId = text(formData, "vehicleId");

  if (!id || !vehicleId) {
    return;
  }

  const nextDueKm = intValue(formData, "nextDueKm") || null;
  const nextDueDate = await estimatedVehicleDueDate(vehicleId, nextDueKm, optionalDate(formData, "nextDueDate"));

  await prisma.vehicleService.update({
    where: { id },
    data: {
      vehicleId,
      type: enumValue(formData, "type", vehicleServiceTypes, "MAINTENANCE"),
      title: text(formData, "title") || "Serviço",
      date: optionalDate(formData, "date") ?? new Date(),
      odometer: intValue(formData, "odometer") || null,
      cost: decimal(formData, "cost"),
      supplier: optionalText(formData, "supplier"),
      nextDueDate,
      nextDueKm,
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath("/");
  revalidatePath("/frota");
  revalidatePath(`/frota/${vehicleId}`);
}

export async function deleteVehicleService(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const id = text(formData, "id");
  const vehicleId = optionalText(formData, "vehicleId");

  if (!id) {
    return;
  }

  await prisma.vehicleService.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/frota");
  if (vehicleId) revalidatePath(`/frota/${vehicleId}`);
}

export async function createSgqRecord(formData: FormData) {
  await requireCanManage();
  const prisma = getPrisma();
  const userId = await getSystemUserId();

  await prisma.sGQRecord.create({
    data: {
      code: optionalText(formData, "code"),
      title: text(formData, "title"),
      description: optionalText(formData, "description"),
      status: enumValue(formData, "status", sgqStatuses, "DRAFT"),
      version: text(formData, "version") || "1.0",
      notes: optionalText(formData, "notes"),
      createdById: userId,
    },
  });

  revalidatePath("/acessos");
}

export async function createEquipmentInterventionPlan(formData: FormData) {
  await requireCanSgq();

  const prisma = getPrisma();
  const equipmentId = text(formData, "equipmentId");

  if (!equipmentId) return;

  await prisma.equipmentInterventionPlan.create({
    data: {
      equipmentId,
      kind: enumValue(formData, "kind", interventionKinds, "MAINTENANCE"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      frequency: enumValue(formData, "frequency", taskFrequencies, "MONTHLY"),
      actions: text(formData, "actions") || "Ações a definir",
      active: text(formData, "active") !== "false",
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}`);
}

export async function updateEquipmentInterventionPlan(formData: FormData) {
  await requireCanSgq();

  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");

  if (!id || !equipmentId) return;

  await prisma.equipmentInterventionPlan.update({
    where: { id },
    data: {
      kind: enumValue(formData, "kind", interventionKinds, "MAINTENANCE"),
      type: enumValue(formData, "type", maintenanceTypes, "INTERNAL"),
      frequency: enumValue(formData, "frequency", taskFrequencies, "MONTHLY"),
      actions: text(formData, "actions") || "Ações a definir",
      active: text(formData, "active") !== "false",
      notes: optionalText(formData, "notes"),
    },
  });

  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}`);
}

export async function deleteEquipmentInterventionPlan(formData: FormData) {
  await requireCanSgq();

  const prisma = getPrisma();
  const id = text(formData, "id");
  const equipmentId = text(formData, "equipmentId");

  if (!id || !equipmentId) return;

  await prisma.equipmentInterventionPlan.delete({
    where: { id },
  });

  revalidatePath(`/equipamentos/${equipmentId}`);
  revalidatePath(`/inventario/${equipmentId}`);
}

