import { getPrisma } from "@/lib/prisma";
import { bankManageScope, type BankActor } from "@/lib/time-bank-service";
import { TimeBankError, validBankDate } from "@/lib/time-bank";
import { lisbonDay } from "@/lib/daily-maintenance";

export function bankPeriod(from?: string, to?: string) {
  const today = lisbonDay(new Date()), start = from || today.slice(0, 7) + "-01", end = to || today;
  if (!validBankDate(start) || !validBankDate(end) || start > end || end > today || Date.parse(end) - Date.parse(start) > 366 * 86400000) throw new TimeBankError("Período inválido. Seleciona até um ano, sem datas futuras.");
  return { from: start, to: end, today };
}
export async function bankTeam(actor: BankActor) {
  const db = getPrisma();
  const people = await db.user.findMany({ where: bankManageScope(actor), select: { id: true, name: true, active: true, attendanceCode: true, department: { select: { name: true } }, timeBankProfile: true, _count: { select: { attendanceDays: { where: { status: { in: ["PENDING", "READY"] } } } } } }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const sums = people.length ? await db.timeBankMovement.groupBy({ by: ["userId"], where: { OR: people.map(p => ({ userId: p.id, ...(p.timeBankProfile?.openingThrough ? { day: { gt: p.timeBankProfile.openingThrough } } : {}) })) }, _sum: { minutes: true } }) : [];
  return people.map(p => { const approved = sums.find(s => s.userId === p.id)?._sum.minutes ?? 0; return { ...p, approved, available: p.timeBankProfile?.openingMinutes == null ? null : p.timeBankProfile.openingMinutes + approved }; });
}
export async function bankStatement(actor: BankActor, userId: string, manage: boolean, period: { from: string; to: string }, page = 1, pendingOnly = false, configurationOnly = false) {
  const db = getPrisma();
  if (!manage && userId !== actor.id) throw new TimeBankError("Só podes consultar o teu banco de horas.");
  const person = await db.user.findFirst({ where: { id: userId, ...(manage ? bankManageScope(actor) : {}) }, select: { id: true, name: true, attendanceCode: true, department: { select: { name: true } }, timeBankProfile: true } });
  if (!person) throw new TimeBankError("Colaborador indisponível.");
  const where = { userId, day: { gte: period.from, lte: period.to } };
  const dayWhere = { ...where, ...(configurationOnly ? { status: "NEEDS_CONFIG" } : pendingOnly ? { status: { in: ["PENDING", "READY"] } } : {}) };
  const [days, count, sum, movements, events] = await Promise.all([
    db.attendanceDay.findMany({ where: dayWhere, orderBy: { day: "desc" }, take: 50, skip: (page - 1) * 50 }),
    db.attendanceDay.count({ where: dayWhere }),
    db.timeBankMovement.aggregate({ where: { userId, ...(person.timeBankProfile?.openingThrough ? { day: { gt: person.timeBankProfile.openingThrough } } : {}) }, _sum: { minutes: true } }),
    db.timeBankMovement.findMany({ where, orderBy: [{ day: "desc" }, { createdAt: "desc" }], take: 100 }),
    db.timeBankEvent.findMany({ where: { userId }, select: { id: true, action: true, reason: true, actorName: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const approved = sum._sum.minutes ?? 0;
  return { person, days, count, movements, events, approved, pendingOnly, configurationOnly, available: person.timeBankProfile?.openingMinutes == null ? null : person.timeBankProfile.openingMinutes + approved };
}
export type BankStatementData = Awaited<ReturnType<typeof bankStatement>>;
