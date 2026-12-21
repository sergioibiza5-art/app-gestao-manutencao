const monthsByPeriod: Record<string, number> = { mensal: 1, trimestral: 3, quadrimestral: 4, semestral: 6, anual: 12, bienal: 24, trienal: 36, quinquenal: 60 };

export function calculatedCalibrationValidity(date: string, periodicity?: string | null): string {
  const months = monthsByPeriod[periodicity?.trim().toLowerCase() || ""];
  if (!months || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const [year, month, day] = date.split("-").map(Number);
  const original = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || original.toISOString().slice(0, 10) !== date) return "";
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export function calibrationValidity(date: Date, periodicity: string | null, supplied: Date | null, manual: boolean) {
  const calculated = calculatedCalibrationValidity(date.toISOString().slice(0, 10), periodicity);
  return { nextDueDate: manual ? supplied : calculated ? new Date(`${calculated}T00:00:00.000Z`) : null, nextDueDateManual: manual };
}
