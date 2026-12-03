import {
  formatLisbonDateTimeInput,
  parseLisbonDateTimeInput,
} from "@/lib/lisbon-time";

export const fgasRuleVersion = "UE 2024/573 - artigos 4, 5, 6 e 7";
export const circuitCategories = {
  REFRIGERATION: "Refrigeração fixa",
  AC: "Ar condicionado fixo",
  HEAT_PUMP: "Bomba de calor fixa",
  ORC: "Ciclo orgânico de Rankine",
  FIRE: "Proteção contra incêndio",
  SWITCHGEAR: "Comutador elétrico",
  OTHER: "Outro / móvel (validar enquadramento)",
};
export const eventKinds = {
  VISIT: "Intervenção técnica / visita única",
  CHECK: "Pesquisa de fugas",
  LEAK: "Fuga detetada",
  REPAIR: "Reparação",
  FOLLOWUP: "Verificação após reparação",
  CHARGE: "Carga de gás",
  RECOVERY: "Recuperação",
  DETECTOR: "Teste do sistema de deteção",
};
export const visitResults = {
  REPAIRED: "Fuga confirmada e reparada",
  CONFIRMED: "Fuga confirmada, por reparar",
  NOT_CONFIRMED: "Fuga não confirmada",
};
export function isGasDetection(event: { kind: string; result: string }) {
  return (
    event.kind === "LEAK" ||
    (event.kind === "CHECK" && event.result === "FAIL") ||
    (event.kind === "VISIT" && ["CONFIRMED", "REPAIRED"].includes(event.result))
  );
}
export const recoveryUses = {
  SAME: "Recarga no mesmo equipamento",
  OTHER: "Recarga noutro equipamento",
  RECYCLE: "Reciclagem",
  RECLAIM: "Valorização",
  DESTROY: "Destruição",
};
export type FgasInput = {
  annex: string;
  chargeKg: number;
  gwp: number | null;
  category: string;
  hermetic: boolean;
  hermeticLabel: boolean;
  residential: boolean;
  detector: boolean;
};
export function fgasAssessment(c: FgasInput) {
  const tonnes = c.gwp == null ? null : (c.chargeKg * c.gwp) / 1000;
  const known =
    ["I", "II1"].includes(c.annex) &&
    c.chargeKg >= 0 &&
    (c.annex !== "I" || (c.gwp != null && c.gwp > 0));
  if (
    !known ||
    !["REFRIGERATION", "AC", "HEAT_PUMP", "ORC"].includes(c.category)
  )
    return {
      tonnes,
      required: null,
      months: null,
      detectorRequired: false,
      reason: "Enquadramento específico por validar pelo HSA",
    };
  const amount = c.annex === "I" ? tonnes! : c.chargeKg;
  const exempt =
    c.hermetic &&
    c.hermeticLabel &&
    ((c.residential && c.chargeKg < 3) || amount < (c.annex === "I" ? 10 : 2));
  if (exempt || amount < (c.annex === "I" ? 5 : 1))
    return {
      tonnes,
      required: false,
      months: null,
      detectorRequired: false,
      reason: exempt
        ? "Isenção para equipamento hermeticamente fechado e rotulado"
        : "Abaixo do limiar de verificação periódica",
    };
  const band =
    amount >= (c.annex === "I" ? 500 : 100)
      ? 3
      : amount >= (c.annex === "I" ? 50 : 10)
        ? 6
        : 12;
  return {
    tonnes,
    required: true,
    months: band * (c.detector ? 2 : 1),
    detectorRequired: band === 3,
    reason: `Verificação de ${band * (c.detector ? 2 : 1)} em ${band * (c.detector ? 2 : 1)} meses`,
  };
}
export function addCalendarMonths(date: Date, months: number) {
  const local = formatLisbonDateTimeInput(date);
  const [year, month, day] = local.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const next = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}${local.slice(10)}`;
  return parseLisbonDateTimeInput(next)!;
}
export function followupWindow(repaired: Date) {
  return { deadline: addCalendarMonths(repaired, 1) };
}
export function validateFollowup(
  repaired: Date,
  checked: Date,
  hours: number | null,
) {
  if (checked < repaired)
    throw new Error("A verificação não pode ser anterior à reparação.");
  if (
    hours == null ||
    hours < 24 ||
    hours > (checked.valueOf() - repaired.valueOf()) / 3600000 + 0.0001
  )
    throw new Error(
      "Confirma pelo menos 24 horas efetivas de funcionamento após a reparação.",
    );
  return checked > followupWindow(repaired).deadline
    ? "Verificada fora de prazo"
    : "Verificada no prazo";
}
export function parseHsaNumber(
  value: unknown,
  optional = false,
): number | null {
  if (value == null || String(value).trim() === "") {
    if (optional) return null;
    throw new Error("Preenche o valor numérico.");
  }
  const text = String(value).trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,6})?$/.test(text))
    throw new Error("Usa um número positivo, até seis casas decimais.");
  const n = Number(text);
  if (!Number.isFinite(n) || n > 1e9) throw new Error("Quantidade inválida.");
  return n;
}
