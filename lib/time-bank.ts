import { parseLisbonDateTimeInput } from "@/lib/lisbon-time";

export class TimeBankError extends Error {}
export const personalBankPath = "/banco-horas";
export const automaticBankActorId = "system:time-bank";
export const dayKinds = { NORMAL: "Dia normal", EXEMPT: "Férias / baixa / ausência justificada", REST: "Descanso", HOLIDAY: "Feriado", COMPENSATION: "Dia completo por compensação" } as const;
export type DayKind = keyof typeof dayKinds;
export type ClockInterval = { start: string; end: string; returned: boolean };
export type BankDayInput = { day: string; intervals: ClockInterval[]; kind: string; morningOnly: boolean; noWorkConfirmed?: boolean; justifiedMinutes?: number | null; lunchMinutes: number | null; lunchAfter: number | null; scheduleStart?: string | null; scheduleEnd?: string | null };
export type WorkSchedule = { from: string; start: string; end: string };
export function validateWorkSchedule(start: string, end: string) {
  if (clockMinutes(end) <= clockMinutes(start)) throw new TimeBankError("O horário previsto deve terminar depois da entrada, no mesmo dia.");
}
export function readWorkSchedules(value: unknown): WorkSchedule[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new TimeBankError("Histórico de horários inválido.");
  const schedules = value.map((row: unknown) => {
    if (!row || typeof row !== "object" || !("from" in row) || !("start" in row) || !("end" in row) || typeof row.from !== "string" || typeof row.start !== "string" || typeof row.end !== "string" || !validBankDate(row.from)) throw new TimeBankError("Horário ou data de início inválidos.");
    validateWorkSchedule(row.start, row.end);
    return { from: row.from, start: row.start, end: row.end };
  }).sort((a, b) => a.from.localeCompare(b.from));
  if (new Set(schedules.map(s => s.from)).size !== schedules.length) throw new TimeBankError("Há horários repetidos na mesma data.");
  return schedules;
}
export function workScheduleForDate(schedules: WorkSchedule[], day: string) {
  return schedules.filter(s => s.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0] ?? null;
}
export const isJanuaryBankLunch = (day: string) => day >= "2026-01-01" && day <= "2026-01-31";
export const bankLunchForDate = (day: string, personalMinutes: number | null) => isJanuaryBankLunch(day) ? 60 : personalMinutes;
export function decimalBankMinutes(value: string) {
  const match = value.trim().match(/^(\d{1,5})(?:[.,](\d{1,3}))?$/);
  if (!match) throw new TimeBankError("Horas decimais inválidas.");
  const minutes = Number(match[1]) * 60 + (match[2] ? Number(match[2]) * 60 / 10 ** match[2].length : 0);
  if (!Number.isInteger(minutes)) throw new TimeBankError("O valor decimal contém frações de minuto que precisam de confirmação.");
  return minutes;
}
export function validBankDate(day: string) {
  return /^20\d{2}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day + "T12:00:00Z").toISOString().slice(0, 10) === day;
}
export function clockMinutes(clock: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) throw new TimeBankError("Corrige as entradas e saídas incompletas ou inválidas.");
  const [h, m] = clock.split(":").map(Number); return h * 60 + m;
}
export function signedBankMinutes(value: string) {
  const match = value.trim().match(/^([+-]?)(\d{1,5}):([0-5]\d)$/);
  if (!match) throw new TimeBankError("Indica horas e minutos, por exemplo 12:30 ou -01:00.");
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}
export function bankTime(minutes: number) {
  return `${minutes < 0 ? "-" : ""}${Math.floor(Math.abs(minutes) / 60)}h ${String(Math.abs(minutes) % 60).padStart(2, "0")}m`;
}
export function readIntervals(json: unknown): ClockInterval[] {
  if (!Array.isArray(json) || json.length > 4) throw new TimeBankError("Máximo de quatro períodos de trabalho por dia.");
  return json.map(row => {
    if (!row || typeof row !== "object" || typeof row.start !== "string" || typeof row.end !== "string" || typeof row.returned !== "boolean") throw new TimeBankError("Períodos de trabalho inválidos.");
    return { start: row.start, end: row.end, returned: row.returned };
  });
}
export function bankLunchBreaks(intervals: ClockInterval[]) {
  const normal = intervals.map((interval, index) => ({ ...interval, period: index + 1 })).filter(i => !i.returned && (i.start || i.end));
  return normal.slice(0, -1).map((interval, after) => ({ after, fromPeriod: interval.period, toPeriod: normal[after + 1].period, start: interval.end, end: normal[after + 1].start }));
}
export function remapBankLunchAfter(previous: ClockInterval[], next: ClockInterval[], after: number | null) {
  const selected = bankLunchBreaks(previous).find(b => b.after === after);
  if (!selected) return null;
  return bankLunchBreaks(next).find(b => b.fromPeriod === selected.fromPeriod && b.toPeriod === selected.toPeriod)?.after ?? null;
}
export function calculateBankDay(input: BankDayInput) {
  if (!validBankDate(input.day) || !Object.hasOwn(dayKinds, input.kind)) throw new TimeBankError("Data ou tipo de dia inválido.");
  if (input.justifiedMinutes != null && (!Number.isInteger(input.justifiedMinutes) || input.justifiedMinutes < 0 || input.justifiedMinutes > 480)) throw new TimeBankError("A ausência justificada deve ter entre 00:00 e 08:00.");
  const intervals = readIntervals(input.intervals).filter(i => i.start || i.end);
  if (input.noWorkConfirmed && intervals.length) throw new TimeBankError("A confirmação de que não trabalhou exige períodos de trabalho vazios.");
  if (input.noWorkConfirmed && !["NORMAL", "EXEMPT"].includes(input.kind)) throw new TimeBankError("A confirmação de que não trabalhou aplica-se a dia normal ou ausência justificada.");
  let end = -1, normalSeen = false, trailingExtraSeen = false;
  const next = new Date(input.day + "T12:00:00Z"); next.setUTCDate(next.getUTCDate() + 1);
  const midnight = parseLisbonDateTimeInput(input.day + "T00:00")!;
  const nextMidnight = parseLisbonDateTimeInput(next.toISOString().slice(0, 10) + "T00:00")!;
  const clockChange = nextMidnight.getTime() - midnight.getTime() !== 86400000;
  const normal: { start: number; end: number }[] = [];
  let returnedMinutes = 0, worked = 0;
  for (const interval of intervals) {
    const start = clockMinutes(interval.start), finish = clockMinutes(interval.end);
    if (clockChange && start < 180) throw new TimeBankError("Picagens de madrugada num dia de mudança da hora exigem apuramento manual confirmado.");
    if (finish <= start) throw new TimeBankError("Saída anterior à entrada: turnos noturnos precisam de correção antes do apuramento.");
    if (start < end) throw new TimeBankError("Existem períodos sobrepostos ou fora de ordem.");
    worked += finish - start;
    // The legacy returned flag identifies separate extras before or after the ordinary shift.
    if (interval.returned) { if (normalSeen) trailingExtraSeen = true; returnedMinutes += finish - start; }
    else {
      if (trailingExtraSeen) throw new TimeBankError("Os extras separados devem ficar antes ou depois dos períodos normais, não entre eles.");
      normalSeen = true; normal.push({ start, end: finish });
    }
    end = finish;
  }
  const weekend = [0, 6].includes(new Date(input.day + "T12:00:00Z").getUTCDay());
  const allExtra = weekend || ["REST", "HOLIDAY"].includes(input.kind);
  if (allExtra) return { rule: "time-bank-v1", worked, lunchActual: 0, lunchDeduction: 0, effective: worked, credit: worked, debit: 0, ignored: 0, returnedMinutes, delta: worked, scheduleAdjustment: 0, scheduleAdjusted: false, consideredIntervals: intervals, requiredMinutes: 0, justifiedMinutes: 0 };
  let scheduleAdjustment = 0;
  if (input.scheduleStart || input.scheduleEnd) {
    if (!input.scheduleStart || !input.scheduleEnd) throw new TimeBankError("Preenche a entrada e a saída do horário previsto.");
    validateWorkSchedule(input.scheduleStart, input.scheduleEnd);
    if (normal.length) {
      const start = clockMinutes(input.scheduleStart), finish = clockMinutes(input.scheduleEnd);
      const first = normal[0], last = normal[normal.length - 1];
      if (first.end <= start) throw new TimeBankError("O primeiro período termina antes da entrada prevista. Confirma o horário ou marca esse período como extra separado.");
      // Ordinary work never starts before the planned entry; late arrivals retain the nine-minute grace.
      if (first.start < start + 10) { scheduleAdjustment += first.start - start; first.start = start; }
      if (Math.abs(last.end - finish) < 10 && last.start < finish) { scheduleAdjustment += finish - last.end; last.end = finish; }
    }
  }
  let normalIndex = 0;
  const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const consideredIntervals = intervals.map(i => { if (i.returned) return i; const n = normal[normalIndex++]; return { ...i, start: clock(n.start), end: clock(n.end) }; });
  const scheduleAdjusted = consideredIntervals.some((row, i) => row.start !== intervals[i].start || row.end !== intervals[i].end);
  const justifiedMinutes = input.kind === "EXEMPT" ? input.justifiedMinutes ?? 480 : 0;
  if (!normal.length && !input.noWorkConfirmed && (input.kind === "NORMAL" || input.kind === "EXEMPT" && justifiedMinutes < 480)) throw new TimeBankError("Sem picagens normais: confirma ausência, compensação ou descanso antes de apurar.");
  let lunchActual = 0, lunchDeduction = 0;
  if (normal.length && !input.morningOnly) {
    if (![30, 60].includes(input.lunchMinutes ?? -1)) throw new TimeBankError("Define a pausa de almoço de 30 ou 60 minutos.");
    if (normal.length > 1) {
      if (input.lunchAfter === null || input.lunchAfter < 0 || input.lunchAfter >= normal.length - 1) throw new TimeBankError("Seleciona a pausa que corresponde ao almoço.");
      lunchActual = normal[input.lunchAfter + 1].start - normal[input.lunchAfter].end;
    }
    // Recorded gaps are already excluded from worked minutes. Only subtract the shortfall.
    lunchDeduction = Math.max(0, input.lunchMinutes! - lunchActual);
  }
  const regularEffective = Math.max(0, worked - returnedMinutes + scheduleAdjustment - lunchDeduction);
  // Only an explicit duration can reduce the work target; an unspecified absence is still reviewed.
  const explicitAbsence = input.kind === "EXEMPT" && input.justifiedMinutes != null;
  const requiredMinutes = explicitAbsence ? 480 - justifiedMinutes : 480;
  const extra = Math.max(0, regularEffective - requiredMinutes);
  const ignored = extra > 0 && extra < 10 ? extra : 0;
  const debit = Math.max(0, 480 - regularEffective - justifiedMinutes);
  const credit = extra - ignored + returnedMinutes;
  return { rule: explicitAbsence ? "time-bank-v4-justified" : input.scheduleStart ? "time-bank-v3-entry" : "time-bank-v1", worked, lunchActual, lunchDeduction, effective: regularEffective + returnedMinutes, credit, debit, ignored, returnedMinutes, delta: credit - debit, scheduleAdjustment, scheduleAdjusted, consideredIntervals, requiredMinutes, justifiedMinutes };
}
export function bankBalance(opening: { openingThrough: string | null; openingMinutes: number | null } | null, movements: { day: string; minutes: number }[]) {
  const sinceOpening = movements.filter(m => !opening?.openingThrough || m.day > opening.openingThrough).reduce((sum, m) => sum + m.minutes, 0);
  return { available: opening?.openingMinutes == null || !opening.openingThrough ? null : opening.openingMinutes + sinceOpening, approved: sinceOpening };
}

export function assessBankDay(input: BankDayInput) {
  let kind = input.kind;
  try {
    const intervals = readIntervals(input.intervals).filter(i => i.start || i.end);
    if (validBankDate(input.day) && [0, 6].includes(new Date(input.day + "T12:00:00Z").getUTCDay()) && !intervals.length) kind = "REST";
    const calc = calculateBankDay({ ...input, intervals, kind });
    const partialAbsence = kind === "EXEMPT" && input.justifiedMinutes == null && intervals.length > 0 && calc.worked < 480 && ![0, 6].includes(new Date(input.day + "T12:00:00Z").getUTCDay());
    const calculation = { ...calc, ...(partialAbsence ? { reviewReason: "Ausência justificada com picagens: falta confirmar a duração da ausência." } : {}) };
    return { kind, calculation, proposedMinutes: calculation.delta, automatic: !partialAbsence && calculation.debit === 0 && calculation.credit <= 30, configurationRequired: false };
  } catch (error) {
    if (!(error instanceof TimeBankError)) throw error;
    return { kind, calculation: { error: error.message }, proposedMinutes: null, automatic: false, configurationRequired: error.message === "Define a pausa de almoço de 30 ou 60 minutos." };
  }
}
