import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { canAdminDepartments } from "@/lib/departments";
import { parseAttendance, type ImportedDay } from "@/lib/attendance-import";
import { assessBankDay, automaticBankActorId, bankLunchForDate, isJanuaryBankLunch, calculateBankDay, readIntervals, readWorkSchedules, workScheduleForDate, validateWorkSchedule, signedBankMinutes, TimeBankError, validBankDate, type BankDayInput } from "@/lib/time-bank";
import { lisbonDay } from "@/lib/daily-maintenance";
import { createHash, randomUUID } from "node:crypto";

export type BankActor = { id: string; name: string; role: string; productionCoordinator: boolean };
type Tx = Prisma.TransactionClient;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export const bankManageScope = (actor: BankActor): Prisma.UserWhereInput => ({ departmentId: { not: null }, ...(!canAdminDepartments(actor) ? { department: { responsibleId: actor.id } } : {}) });
async function person(tx: Tx, actor: BankActor, id: string) {
  const found = await tx.user.findFirst({ where: { id, ...bankManageScope(actor) }, select: { id: true, name: true, attendanceCode: true, departmentId: true, timeBankProfile: true } });
  if (!found) throw new TimeBankError("Colaborador indisponível ou fora do teu departamento.");
  return found;
}
async function lockPerson(tx: Tx, id: string) {
  // Department assignments and bank mutations must use the same authorization snapshot.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'), hashtext(${id}))`;
}
async function requireOpenBankMonth(tx: Tx, userId: string, day: string) {
  const month = day.slice(0, 7);
  if (await tx.timeBankMovement.findFirst({ where: { userId, kind: "MONTH_SETTLEMENT", day: { startsWith: month } }, select: { id: true } })) {
    throw new TimeBankError(`O mês ${month.split("-").reverse().join("/")} foi liquidado pelo RH e não entra no banco de horas. O histórico foi preservado.`);
  }
}
function date(day: string) {
  if (!validBankDate(day) || day > lisbonDay(new Date())) throw new TimeBankError("Seleciona uma data válida, não futura.");
  return day;
}
function reason(value: string) {
  if (!value.trim() || value.length > 2000) throw new TimeBankError("Indica um motivo com até 2000 caracteres.");
  return value.trim();
}
async function event(tx: Tx, actor: BankActor, userId: string, action: string, why: string, before: unknown, after: unknown, dayId?: string) {
  await tx.timeBankEvent.create({ data: { userId, dayId, action, reason: why, actorId: actor.id, actorName: actor.name, before: json(before), after: json(after) } });
}

const automaticActor = { id: automaticBankActorId, name: "Automático" };
type PriorApproval = { approvedAt: Date | null; approvedById: string | null; approvedMinutes: number };
function dayOutcome(input: BankDayInput, old?: PriorApproval, pendingStatus = "PENDING") {
  const assessment = assessBankDay(input);
  // Previously manual approvals require a human to confirm any revised source.
  const automatic = assessment.automatic && (!old?.approvedAt || old.approvedById === automaticActor.id);
  return { ...assessment, automatic, fields: {
    kind: assessment.kind, calculation: json(assessment.calculation), proposedMinutes: assessment.proposedMinutes,
    status: automatic ? "APPROVED" : assessment.configurationRequired ? "NEEDS_CONFIG" : pendingStatus,
    ...(automatic ? { approvedMinutes: assessment.proposedMinutes!, approvedAt: new Date(), approvedById: automaticActor.id, approvedByName: automaticActor.name } : {}),
  } };
}
function queueAutomaticDay(userId: string, day: string, id: string, old: PriorApproval | undefined, outcome: ReturnType<typeof dayOutcome>, movements: Prisma.TimeBankMovementCreateManyInput[], events: Prisma.TimeBankEventCreateManyInput[]) {
  if (!outcome.automatic) return;
  const minutes = outcome.proposedMinutes! - (old?.approvedMinutes ?? 0);
  if (minutes) movements.push({ userId, dayId: id, day, minutes, kind: "DAY", reason: "Apuramento automático: extra até 30 minutos, sem horas em falta", actorId: automaticActor.id, actorName: automaticActor.name });
  events.push({ userId, dayId: id, action: "Dia aprovado automaticamente", reason: "Regras automáticas: descanso ou crédito até 30 minutos, sem débito e sem erros nas picagens.", actorId: automaticActor.id, actorName: automaticActor.name, before: json(old ?? null), after: json(outcome.fields) });
}
async function saveAutomaticRecords(tx: Tx, movements: Prisma.TimeBankMovementCreateManyInput[], events: Prisma.TimeBankEventCreateManyInput[]) {
  for (let i = 0; i < movements.length; i += 200) await tx.timeBankMovement.createMany({ data: movements.slice(i, i + 200) });
  for (let i = 0; i < events.length; i += 200) await tx.timeBankEvent.createMany({ data: events.slice(i, i + 200) });
}
type MappedDay = ImportedDay & { userId: string; departmentId: string; expectedRevision: number };
export type BankPreview = { id: string; people: { name: string; code: string; days: number; newDays: number; changedDays: number; sameDays: number }[]; from: string; to: string; count: number; ignored?: { codes: string[]; days: number } };

export type PositiveBankPreview = { id: string; count: number; minutes: number; from: string; to: string; people: { id: string; name: string; department: string; count: number; minutes: number }[] };
type PositiveSnapshot = { id: string; userId: string; departmentId: string; revision: number; minutes: number; previous: number };
type PositiveDay = Prisma.AttendanceDayGetPayload<{ include: { user: { select: { departmentId: true; name: true; department: true } } } }>;
function positiveCredit(row: PositiveDay) {
  if (!["PENDING", "READY"].includes(row.status) || !row.user.departmentId || row.day > lisbonDay(new Date())) return null;
  if (isJanuaryBankLunch(row.day) && row.lunchMinutes !== 60) return null;
  try {
    const result = assessBankDay({ ...row, intervals: readIntervals(row.intervals) });
    if ("error" in result.calculation || result.calculation.reviewReason || result.configurationRequired || result.calculation.debit > 0) return null;
    const proposed = result.proposedMinutes;
    return proposed !== null && proposed > 0 && proposed === row.proposedMinutes && proposed > row.approvedMinutes ? proposed - row.approvedMinutes : null;
  } catch { return null; }
}
async function requireBankManager(tx: Pick<Tx, "department">, actor: BankActor) {
  if (!canAdminDepartments(actor) && !await tx.department.count({ where: { responsibleId: actor.id } })) throw new TimeBankError("Sem autorização para aprovar horas da equipa.");
}
export async function previewPositiveBankDays(actor: BankActor): Promise<PositiveBankPreview> {
  const db = getPrisma();
  await requireBankManager(db, actor);
  const rows = await db.attendanceDay.findMany({ where: { status: { in: ["PENDING", "READY"] }, proposedMinutes: { gt: 0 }, user: bankManageScope(actor) }, include: { user: { select: { departmentId: true, name: true, department: true } } }, orderBy: [{ day: "asc" }, { id: "asc" }], take: 4001 });
  if (rows.length > 4000) throw new TimeBankError("Existem mais de 4000 dias positivos. Aprova alguns dias antes de continuar.");
  const selected: PositiveSnapshot[] = [], people = new Map<string, PositiveBankPreview["people"][number]>();
  let minutes = 0, from = "", to = "";
  for (const row of rows) {
    const credit = positiveCredit(row); if (credit === null) continue;
    selected.push({ id: row.id, userId: row.userId, departmentId: row.user.departmentId!, revision: row.revision, minutes: row.proposedMinutes!, previous: row.approvedMinutes });
    const p = people.get(row.userId) ?? { id: row.userId, name: row.user.name, department: row.user.department!.name, count: 0, minutes: 0 };
    p.count++; p.minutes += credit; people.set(row.userId, p); minutes += credit;
    if (!from) from = row.day; to = row.day;
  }
  const summary = { count: selected.length, minutes, from, to, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, "pt")) };
  if (!selected.length) return { id: "", ...summary };
  const upload = await db.attendanceUpload.create({ data: { actorId: actor.id, actorName: actor.name, status: "POSITIVE_PREVIEW", payload: json(selected), summary: json(summary) } });
  return { id: upload.id, ...summary };
}
export async function approvePositiveBankDays(actor: BankActor, previewId: string) {
  return getPrisma().$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
    await requireBankManager(tx, actor);
    const upload = await tx.attendanceUpload.findFirst({ where: { id: previewId, actorId: actor.id, status: { in: ["POSITIVE_PREVIEW", "POSITIVE_APPROVED"] } } });
    if (!upload || Date.now() - upload.createdAt.getTime() > 86400000) throw new TimeBankError("Pré-visualização expirada. Atualiza a lista de horas positivas.");
    const selected = upload.payload as unknown as PositiveSnapshot[];
    const snapshot = new Map(selected.map(row => [row.id, row]));
    const ids = selected.map(r => r.id);
    for (const id of [...new Set(selected.map(r => r.userId))].sort()) { await lockPerson(tx, id); await person(tx, actor, id); }
    const rows = await tx.attendanceDay.findMany({ where: { id: { in: ids }, user: bankManageScope(actor) }, include: { user: { select: { departmentId: true, name: true, department: true } } } });
    if (rows.length !== selected.length || rows.some(r => r.userId !== snapshot.get(r.id)?.userId || r.user.departmentId !== snapshot.get(r.id)?.departmentId)) throw new TimeBankError("As atribuições da equipa mudaram. Atualiza a lista de horas positivas.");
    const minutes = selected.reduce((n, r) => n + r.minutes - r.previous, 0);
    if (upload.status === "POSITIVE_APPROVED") return { count: rows.length, minutes, repeated: true };
    for (const row of rows) {
      const old = snapshot.get(row.id)!;
      if (row.revision !== old.revision || row.approvedMinutes !== old.previous || row.proposedMinutes !== old.minutes || positiveCredit(row) === null) throw new TimeBankError("Há dias alterados desde a pré-visualização. Atualiza a lista de horas positivas antes de aprovar.");
    }
    const now = new Date(), why = "Aprovação em conjunto das horas extras positivas";
    const groups = new Map<number, string[]>();
    for (const row of rows) groups.set(row.proposedMinutes!, [...(groups.get(row.proposedMinutes!) ?? []), row.id]);
    for (const [amount, groupIds] of groups) await tx.attendanceDay.updateMany({ where: { id: { in: groupIds } }, data: { approvedMinutes: amount, approvedAt: now, approvedById: actor.id, approvedByName: actor.name, status: "APPROVED", revision: { increment: 1 } } });
    await saveAutomaticRecords(tx, rows.map(row => ({ userId: row.userId, dayId: row.id, day: row.day, minutes: row.proposedMinutes! - row.approvedMinutes, kind: "DAY", reason: why, actorId: actor.id, actorName: actor.name })), rows.map(row => ({ userId: row.userId, dayId: row.id, action: "Horas positivas aprovadas em conjunto", reason: why, actorId: actor.id, actorName: actor.name, before: json(row), after: json({ previewId, approvedMinutes: row.proposedMinutes, status: "APPROVED", revision: row.revision + 1 }) })));
    await tx.attendanceUpload.update({ where: { id: upload.id }, data: { status: "POSITIVE_APPROVED", importedAt: now } });
    return { count: rows.length, minutes, repeated: false };
  }, { timeout: 60000 });
}

export async function previewAttendance(actor: BankActor, files: { name: string; bytes: Uint8Array }[], from: string, to: string): Promise<BankPreview> {
  date(from); date(to);
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000) throw new TimeBankError("Seleciona um período de até um ano.");
  if (!files.length || files.length > 10 || files.reduce((n, f) => n + f.bytes.length, 0) > 4_000_000) throw new TimeBankError("Máximo de 10 ficheiros e 4 MB por envio.");
  const db = getPrisma();
  if (!canAdminDepartments(actor) && !await db.department.count({ where: { responsibleId: actor.id } })) throw new TimeBankError("Sem autorização para importar picagens.");
  if (await db.attendanceUpload.count({ where: { actorId: actor.id, status: "PREVIEW", createdAt: { gte: new Date(Date.now() - 3600000) } } }) >= 20) throw new TimeBankError("Já existem muitas pré-visualizações recentes. Aguarda antes de criar outra.");
  const rows = new Map<string, ImportedDay>();
  for (const file of files) {
    if (file.name.length > 180) throw new TimeBankError("Nome de ficheiro demasiado longo.");
    for (const row of parseAttendance(file.bytes, file.name).filter(r => r.day >= from && r.day <= to)) {
      const key = row.code + ":" + row.day, previous = rows.get(key);
      if (previous && previous.rawHash !== row.rawHash) throw new TimeBankError(`Existem picagens diferentes para ${row.code} em ${row.day}. Envia apenas a versão correta.`);
      rows.set(key, row);
    }
  }
  if (!rows.size || rows.size > 4000) throw new TimeBankError("Seleciona entre 1 e 4000 dias no período indicado.");
  const codes = [...new Set([...rows.values()].map(r => r.code))];
  const assigned = await db.user.findMany({ where: { attendanceCode: { in: codes }, departmentId: { not: null } }, select: { attendanceCode: true } });
  const assignedCodes = new Set(assigned.map(p => p.attendanceCode));
  const ignored = { codes: codes.filter(code => !assignedCodes.has(code)), days: 0 };
  for (const [key, row] of rows) if (!assignedCodes.has(row.code)) { rows.delete(key); ignored.days++; }
  if (!rows.size) throw new TimeBankError(`Todos os ${ignored.codes.length} números iTIME foram ignorados por não terem colaborador e departamento associados. Não há dias para importar.`);
  const people = await db.user.findMany({ where: { attendanceCode: { in: codes }, ...bankManageScope(actor) }, select: { id: true, name: true, departmentId: true, attendanceCode: true } });
  for (const code of codes) if (assignedCodes.has(code) && !people.some(p => p.attendanceCode === code)) throw new TimeBankError("O ficheiro inclui colaboradores de um departamento que não estás autorizado a gerir.");
  const existing = await db.attendanceDay.findMany({ where: { userId: { in: people.map(p => p.id) }, day: { gte: from, lte: to } }, select: { userId: true, day: true, rawHash: true, revision: true } });
  const lookup = new Map(existing.map(d => [d.userId + ":" + d.day, d.rawHash]));
  const payload: MappedDay[] = [...rows.values()].map(row => { const p = people.find(p => p.attendanceCode === row.code)!; return { ...row, userId: p.id, departmentId: p.departmentId!, expectedRevision: existing.find(e => e.userId === p.id && e.day === row.day)?.revision ?? 0 }; });
  const summary = { from, to, count: payload.length, ignored, people: people.map(p => {
    const days = payload.filter(d => d.userId === p.id);
    const sameDays = days.filter(d => lookup.get(p.id + ":" + d.day) === d.rawHash).length;
    const newDays = days.filter(d => !lookup.has(p.id + ":" + d.day)).length;
    return { name: p.name, code: p.attendanceCode!, days: days.length, newDays, sameDays, changedDays: days.length - newDays - sameDays };
  }) };
  const upload = await db.attendanceUpload.create({ data: { actorId: actor.id, actorName: actor.name, payload: json(payload), summary: json({ ...summary, files: files.map(f => ({ name: f.name, sha256: createHash("sha256").update(f.bytes).digest("hex") })) }) } });
  return { id: upload.id, ...summary };
}

export async function confirmAttendance(actor: BankActor, uploadId: string) {
  return getPrisma().$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('attendance-upload'), hashtext(${uploadId}))`;
    const upload = await tx.attendanceUpload.findFirst({ where: { id: uploadId, actorId: actor.id } });
    if (!upload || !["PREVIEW", "IMPORTED"].includes(upload.status) || Date.now() - upload.createdAt.getTime() > 86400000) throw new TimeBankError("Pré-visualização expirada. Volta a selecionar os ficheiros.");
    const rows = upload.payload as unknown as MappedDay[];
    if (rows.some(row => !("justifiedMinutes" in row))) throw new TimeBankError("O formato de revisão foi atualizado. Volta a pré-visualizar os ficheiros.");
    const ids = [...new Set(rows.map(r => r.userId))].sort();
    for (const id of ids) await lockPerson(tx, id);
    for (const id of ids) {
      const p = await person(tx, actor, id);
      if (rows.some(r => r.userId === id && (r.code !== p.attendanceCode || r.departmentId !== p.departmentId))) throw new TimeBankError("As atribuições da equipa mudaram. Cria uma nova pré-visualização.");
    }
    if (upload.status === "IMPORTED") return { changed: 0, same: rows.length, automatic: 0, configuration: 0 };
    let changed = 0, same = 0, automatic = 0, configuration = 0;
    const profiles = await tx.timeBankProfile.findMany({ where: { userId: { in: ids } } });
    const closedMonths = new Set((await tx.timeBankMovement.findMany({ where: { userId: { in: ids }, kind: "MONTH_SETTLEMENT" }, select: { userId: true, day: true } })).map(m => `${m.userId}:${m.day.slice(0, 7)}`));
    const existing = await tx.attendanceDay.findMany({ where: { userId: { in: ids }, day: { in: [...new Set(rows.map(r => r.day))] } } });
    const lookup = new Map(existing.map(d => [d.userId + ":" + d.day, d]));
    const newDays: Prisma.AttendanceDayCreateManyInput[] = [], events: Prisma.TimeBankEventCreateManyInput[] = [], movements: Prisma.TimeBankMovementCreateManyInput[] = [];
    if (rows.filter(r => { const old = lookup.get(r.userId + ":" + r.day); return old && old.rawHash !== r.rawHash; }).length > 500) throw new TimeBankError("Há mais de 500 dias alterados. Divide a importação por meses.");
    for (const row of rows) {
      const old = lookup.get(row.userId + ":" + row.day);
      if (old?.rawHash === row.rawHash) { same++; continue; }
      if (closedMonths.has(`${row.userId}:${row.day.slice(0, 7)}`)) throw new TimeBankError(`O mês ${row.day.slice(0, 7).split("-").reverse().join("/")} foi liquidado pelo RH. A importação não pode substituir esse histórico.`);
      if ((old?.revision ?? 0) !== row.expectedRevision) throw new TimeBankError("Há dias alterados desde a pré-visualização. Volta a pré-visualizar os ficheiros.");
      const profile = profiles.find(p => p.userId === row.userId);
      const lunchMinutes = bankLunchForDate(row.day, profile?.lunchMinutes ?? null);
      const habitual = workScheduleForDate(readWorkSchedules(profile?.workSchedules), row.day);
      const schedule = old?.scheduleOverride ? { scheduleStart: old.scheduleStart, scheduleEnd: old.scheduleEnd } : { scheduleStart: habitual?.start ?? null, scheduleEnd: habitual?.end ?? null };
      // With multiple gaps, a supervisor must distinguish lunch from other breaks or return visits.
      const inputs = { day: row.day, intervals: row.intervals, kind: row.kind, morningOnly: false, justifiedMinutes: row.justifiedMinutes, lunchMinutes, lunchAfter: row.intervals.length === 2 ? 0 : null, ...schedule };
      const outcome = dayOutcome(inputs, old);
      const data = { raw: json(row.raw), rawHash: row.rawHash, sourceName: row.sourceName, importId: upload.id, intervals: json(row.intervals), morningOnly: false, noWorkConfirmed: false, justifiedMinutes: row.justifiedMinutes, lunchMinutes, lunchAfter: inputs.lunchAfter, notes: row.notes, ...schedule, ...outcome.fields };
      const id = old?.id ?? randomUUID();
      if (old) await tx.attendanceDay.update({ where: { id }, data: { ...data, revision: { increment: 1 } } });
      else newDays.push({ id, ...data, userId: row.userId, day: row.day });
      events.push({ userId: row.userId, dayId: id, action: old ? "Nova origem importada" : "Picagens importadas", reason: row.sourceName, actorId: actor.id, actorName: actor.name, before: json(old ?? null), after: json({ ...data, id, day: row.day }) });
      queueAutomaticDay(row.userId, row.day, id, old, outcome, movements, events);
      if (outcome.automatic) automatic++;
      if (outcome.configurationRequired) configuration++;
      changed++;
    }
    for (let i = 0; i < newDays.length; i += 200) await tx.attendanceDay.createMany({ data: newDays.slice(i, i + 200) });
    await saveAutomaticRecords(tx, movements, events);
    await tx.attendanceUpload.update({ where: { id: upload.id }, data: { status: "IMPORTED", importedAt: new Date() } });
    return { changed, same, automatic, configuration };
  }, { timeout: 60000 });
}

export async function reviewBankDay(actor: BankActor, id: string, revision: number, inputs: { intervals: unknown; kind: string; morningOnly: boolean; noWorkConfirmed?: boolean; justifiedMinutes?: number | null; lunchMinutes: number | null; lunchAfter: number | null; notes: string; reason: string; scheduleOverride?: boolean; scheduleStart?: string; scheduleEnd?: string }) {
  return getPrisma().$transaction(async tx => {
    const found = await tx.attendanceDay.findUnique({ where: { id }, select: { userId: true } });
    if (!found) throw new TimeBankError("Dia indisponível.");
    await lockPerson(tx, found.userId); const p = await person(tx, actor, found.userId);
    const old = await tx.attendanceDay.findUniqueOrThrow({ where: { id } });
    if (old.revision !== revision) throw new TimeBankError("O dia foi alterado noutra janela. Atualiza antes de guardar.");
    await requireOpenBankMonth(tx, old.userId, old.day);
    const why = reason(inputs.reason);
    if (inputs.notes.length > 2000) throw new TimeBankError("Observações: máximo de 2000 caracteres.");
    const intervals = readIntervals(inputs.intervals);
    const noWorkConfirmed = inputs.noWorkConfirmed ?? old.noWorkConfirmed;
    const lunchMinutes = bankLunchForDate(old.day, inputs.lunchMinutes);
    const habitual = workScheduleForDate(readWorkSchedules(p.timeBankProfile?.workSchedules), old.day);
    const schedule = inputs.scheduleOverride === undefined
      ? { scheduleStart: old.scheduleStart, scheduleEnd: old.scheduleEnd, scheduleOverride: old.scheduleOverride }
      : inputs.scheduleOverride ? { scheduleStart: inputs.scheduleStart || null, scheduleEnd: inputs.scheduleEnd || null, scheduleOverride: true }
      : { scheduleStart: habitual?.start ?? null, scheduleEnd: habitual?.end ?? null, scheduleOverride: false };
    if (schedule.scheduleOverride && (!schedule.scheduleStart || !schedule.scheduleEnd)) throw new TimeBankError("Preenche a entrada e a saída do horário diferente deste dia.");
    if (schedule.scheduleStart && schedule.scheduleEnd) validateWorkSchedule(schedule.scheduleStart, schedule.scheduleEnd);
    const outcome = dayOutcome({ ...inputs, ...schedule, intervals, noWorkConfirmed, lunchMinutes, day: old.day }, old, "READY");
    if (outcome.proposedMinutes === null) throw new TimeBankError("error" in outcome.calculation ? outcome.calculation.error : "Picagens por corrigir.");
    const saved = await tx.attendanceDay.update({ where: { id }, data: { intervals: json(intervals), morningOnly: inputs.morningOnly, noWorkConfirmed, justifiedMinutes: inputs.justifiedMinutes ?? null, lunchMinutes, lunchAfter: inputs.lunchAfter, notes: inputs.notes, ...schedule, ...outcome.fields, revision: { increment: 1 } } });
    await event(tx, actor, old.userId, "Dia revisto", why, old, saved, id);
    const movements: Prisma.TimeBankMovementCreateManyInput[] = [], events: Prisma.TimeBankEventCreateManyInput[] = [];
    queueAutomaticDay(old.userId, old.day, id, old, outcome, movements, events); await saveAutomaticRecords(tx, movements, events);
    return { ...outcome.calculation, automatic: outcome.automatic };
  });
}

export async function approveBankDays(actor: BankActor, selected: { id: string; revision: number }[]) {
  if (!selected.length || selected.length > 50 || new Set(selected.map(s => s.id)).size !== selected.length) throw new TimeBankError("Seleciona entre 1 e 50 dias revistos.");
  return getPrisma().$transaction(async tx => {
    const rows = await tx.attendanceDay.findMany({ where: { id: { in: selected.map(s => s.id) } } });
    if (rows.length !== selected.length) throw new TimeBankError("Há dias indisponíveis.");
    for (const id of [...new Set(rows.map(r => r.userId))].sort()) { await lockPerson(tx, id); await person(tx, actor, id); }
    const current = await tx.attendanceDay.findMany({ where: { id: { in: selected.map(s => s.id) } } });
    for (const row of current) {
      await requireOpenBankMonth(tx, row.userId, row.day);
      if (row.revision !== selected.find(s => s.id === row.id)!.revision || row.status !== "READY" || row.proposedMinutes === null) throw new TimeBankError("Um dia mudou ou ainda não está revisto. Atualiza a lista.");
      if (isJanuaryBankLunch(row.day) && row.lunchMinutes !== 60) throw new TimeBankError("Janeiro de 2026 tem pausa de 1 hora. Revê o dia antes de aprovar.");
      const calc = calculateBankDay({ ...row, intervals: readIntervals(row.intervals) });
      if (calc.delta !== row.proposedMinutes) throw new TimeBankError("O cálculo mudou. Revê o dia antes de aprovar.");
      const saved = await tx.attendanceDay.update({ where: { id: row.id }, data: { approvedMinutes: calc.delta, approvedAt: new Date(), approvedById: actor.id, approvedByName: actor.name, status: "APPROVED", revision: { increment: 1 } } });
      await tx.timeBankMovement.create({ data: { userId: row.userId, dayId: row.id, day: row.day, minutes: calc.delta - row.approvedMinutes, kind: "DAY", reason: row.approvedAt ? "Retificação de dia anteriormente aprovado" : "Apuramento diário aprovado", actorId: actor.id, actorName: actor.name } });
      await event(tx, actor, row.userId, "Dia aprovado", "Validação do crédito e débito diários", row, saved, row.id);
    }
    return current.length;
  }, { timeout: 30000 });
}

export async function rejectBankDay(actor: BankActor, id: string, revision: number, why: string) {
  return getPrisma().$transaction(async tx => {
    const found = await tx.attendanceDay.findUnique({ where: { id }, select: { userId: true } });
    if (!found) throw new TimeBankError("Dia indisponível.");
    await lockPerson(tx, found.userId); await person(tx, actor, found.userId);
    const old = await tx.attendanceDay.findUniqueOrThrow({ where: { id } });
    if (old.revision !== revision || old.status === "APPROVED") throw new TimeBankError("O dia mudou ou já foi aprovado. Revê-o antes de retificar.");
    await requireOpenBankMonth(tx, old.userId, old.day);
    const saved = await tx.attendanceDay.update({ where: { id }, data: { status: "REJECTED", revision: { increment: 1 } } });
    await event(tx, actor, old.userId, "Revisão rejeitada", reason(why), old, saved, id);
  });
}

async function refreshLunchDays(tx: Tx, actor: BankActor, userId: string, personalMinutes: number | null, why: string, januaryOnly = false) {
  const rows = await tx.attendanceDay.findMany({ where: { userId, status: { in: ["PENDING", "READY", "NEEDS_CONFIG"] }, day: { gte: "2026-01-01", ...(januaryOnly ? { lte: "2026-01-31" } : {}) } } });
  const events: Prisma.TimeBankEventCreateManyInput[] = [], movements: Prisma.TimeBankMovementCreateManyInput[] = [];
  let changed = 0, automatic = 0;
  for (const old of rows) {
    const lunchMinutes = bankLunchForDate(old.day, personalMinutes);
    if (old.lunchMinutes === lunchMinutes) continue;
    const outcome = dayOutcome({ ...old, intervals: readIntervals(old.intervals), lunchMinutes }, old);
    const saved = await tx.attendanceDay.update({ where: { id: old.id }, data: { lunchMinutes, ...outcome.fields, revision: { increment: 1 } } });
    events.push({ userId, dayId: old.id, action: "Pausa de almoço recalculada", reason: why, actorId: actor.id, actorName: actor.name, before: json(old), after: json(saved) });
    queueAutomaticDay(userId, old.day, old.id, old, outcome, movements, events);
    changed++; if (outcome.automatic) automatic++;
  }
  await saveAutomaticRecords(tx, movements, events);
  return { changed, automatic };
}

export async function reconcileJanuaryLunch(actor: BankActor, userId: string) {
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); await person(tx, actor, userId);
    return (await refreshLunchDays(tx, actor, userId, null, "Janeiro de 2026: pausa de 1 hora definida para todos. Aprovações anteriores preservadas.", true)).changed;
  }, { timeout: 60000 });
}

export async function configureBank(actor: BankActor, userId: string, revision: number, command: "lunch" | "opening", data: { lunchMinutes?: number; applyExisting?: boolean; through?: string; amount?: string; reason: string }) {
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); await person(tx, actor, userId);
    if (command === "opening" && !canAdminDepartments(actor)) throw new TimeBankError("Só o administrador pode introduzir ou corrigir saldos anteriores.");
    const old = await tx.timeBankProfile.findUnique({ where: { userId } });
    if ((old?.revision ?? 0) !== revision) throw new TimeBankError("A configuração mudou noutra janela. Atualiza antes de guardar.");
    const why = reason(data.reason);
    const update = command === "lunch"
      ? (() => { if (![30, 60].includes(data.lunchMinutes ?? -1)) throw new TimeBankError("Escolhe almoço de 30 ou 60 minutos."); return { lunchMinutes: data.lunchMinutes }; })()
      : { openingThrough: date(data.through || ""), openingMinutes: signedBankMinutes(data.amount || "") };
    const saved = old ? await tx.timeBankProfile.update({ where: { userId }, data: { ...update, revision: { increment: 1 } } }) : await tx.timeBankProfile.create({ data: { userId, ...update } });
    await event(tx, actor, userId, command === "lunch" ? "Pausa de almoço definida" : "Saldo anterior definido", why, old, saved);
    const result = command === "lunch" && data.applyExisting ? await refreshLunchDays(tx, actor, userId, saved.lunchMinutes, why) : { changed: 0, automatic: 0 };
    return { changedDays: result.changed, automaticDays: result.automatic };
  }, { timeout: 60000 });
}

export async function configureBankSchedule(actor: BankActor, userId: string, revision: number, data: { from: string; start: string; end: string; applyExisting: boolean; reason: string }) {
  if (!validBankDate(data.from)) throw new TimeBankError("Seleciona a data de início do horário habitual.");
  validateWorkSchedule(data.start, data.end);
  const why = reason(data.reason);
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); await person(tx, actor, userId);
    const old = await tx.timeBankProfile.findUnique({ where: { userId } });
    if ((old?.revision ?? 0) !== revision) throw new TimeBankError("A configuração mudou noutra janela. Atualiza antes de guardar.");
    const schedules = readWorkSchedules([...(readWorkSchedules(old?.workSchedules).filter(s => s.from !== data.from)), { from: data.from, start: data.start, end: data.end }]);
    const saved = old ? await tx.timeBankProfile.update({ where: { userId }, data: { workSchedules: json(schedules), revision: { increment: 1 } } }) : await tx.timeBankProfile.create({ data: { userId, workSchedules: json(schedules) } });
    await event(tx, actor, userId, "Horário habitual definido", why, old, saved);
    const rows = data.applyExisting ? await tx.attendanceDay.findMany({ where: { userId, day: { gte: data.from }, status: { in: ["PENDING", "READY", "NEEDS_CONFIG"] }, scheduleOverride: false }, orderBy: { day: "asc" } }) : [];
    const movements: Prisma.TimeBankMovementCreateManyInput[] = [], events: Prisma.TimeBankEventCreateManyInput[] = [];
    let changed = 0, automatic = 0;
    for (const row of rows) {
      const habitual = workScheduleForDate(schedules, row.day)!;
      if (row.scheduleStart === habitual.start && row.scheduleEnd === habitual.end) continue;
      const schedule = { scheduleStart: habitual.start, scheduleEnd: habitual.end };
      const outcome = dayOutcome({ ...row, ...schedule, intervals: readIntervals(row.intervals) }, row);
      const revised = await tx.attendanceDay.update({ where: { id: row.id }, data: { ...schedule, ...outcome.fields, revision: { increment: 1 } } });
      events.push({ userId, dayId: row.id, action: "Horário do dia recalculado", reason: why, actorId: actor.id, actorName: actor.name, before: json(row), after: json(revised) });
      queueAutomaticDay(userId, row.day, row.id, row, outcome, movements, events);
      changed++; if (outcome.automatic) automatic++;
    }
    await saveAutomaticRecords(tx, movements, events);
    return { changed, automatic };
  }, { timeout: 60000 });
}

export async function reconcileBankAutomation(actor: BankActor, userId: string) {
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); await person(tx, actor, userId);
    const rows = await tx.attendanceDay.findMany({ where: { userId, status: { in: ["PENDING", "READY", "NEEDS_CONFIG"] } }, orderBy: { day: "asc" } });
    const events: Prisma.TimeBankEventCreateManyInput[] = [], movements: Prisma.TimeBankMovementCreateManyInput[] = [];
    let automatic = 0, configuration = 0;
    for (const old of rows) {
      const outcome = dayOutcome({ ...old, intervals: readIntervals(old.intervals) }, old, old.status);
      if (!outcome.automatic) {
        if (outcome.configurationRequired) {
          configuration++;
          if (old.status !== "NEEDS_CONFIG") {
            const saved = await tx.attendanceDay.update({ where: { id: old.id }, data: { ...outcome.fields, revision: { increment: 1 } } });
            events.push({ userId, dayId: old.id, action: "Dia a aguardar pausa de almoço", reason: "Falta escolher a pausa individual de 30 ou 60 minutos.", actorId: automaticActor.id, actorName: automaticActor.name, before: json(old), after: json(saved) });
          }
        }
        continue;
      }
      await tx.attendanceDay.update({ where: { id: old.id }, data: { ...outcome.fields, revision: { increment: 1 } } });
      queueAutomaticDay(userId, old.day, old.id, old, outcome, movements, events); automatic++;
    }
    await saveAutomaticRecords(tx, movements, events);
    return { automatic, configuration, pending: rows.length - automatic - configuration, minutes: movements.reduce((s, m) => s + m.minutes, 0) };
  }, { timeout: 60000 });
}

export async function adjustBank(actor: BankActor, userId: string, day: string, amount: string, why: string, requestId: string) {
  return postBankMovement(actor, userId, day, amount, why, requestId, "ADJUSTMENT");
}

export async function recordBankPayment(actor: BankActor, userId: string, day: string, hours: string, why: string, requestId: string, expectedDepartmentId?: string) {
  if (signedBankMinutes(hours) <= 0) throw new TimeBankError("Indica uma quantidade positiva de horas já pagas, em horas:minutos.");
  return postBankMovement(actor, userId, day, "-" + hours.trim().replace(/^\+/, ""), "Pagamento de horas: " + reason(why), requestId, "PAYMENT", expectedDepartmentId);
}

async function postBankMovement(actor: BankActor, userId: string, day: string, amount: string, why: string, requestId: string, kind: "ADJUSTMENT" | "PAYMENT", expectedDepartmentId?: string) {
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); const p = await person(tx, actor, userId);
    if (expectedDepartmentId && p.departmentId !== expectedDepartmentId) throw new TimeBankError("O departamento do colaborador mudou. Confirma a associação antes do pagamento.");
    date(day); const minutes = signedBankMinutes(amount);
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new TimeBankError("Pedido de ajuste inválido. Atualiza a página.");
    const previous = await tx.timeBankMovement.findUnique({ where: { requestId } });
    if (previous) {
      if (previous.userId !== userId || previous.actorId !== actor.id || previous.day !== day || previous.minutes !== minutes || previous.reason !== why.trim() || previous.kind !== kind) throw new TimeBankError("Este pedido de movimento já foi utilizado.");
      return;
    }
    if (!minutes) throw new TimeBankError("O ajuste não pode ser zero.");
    await requireOpenBankMonth(tx, userId, day);
    if (p.timeBankProfile?.openingThrough && day <= p.timeBankProfile.openingThrough) throw new TimeBankError("O ajuste deve ser posterior à data do saldo anterior.");
    const saved = await tx.timeBankMovement.create({ data: { requestId, userId, day, minutes, kind, reason: reason(why), actorId: actor.id, actorName: actor.name } });
    await event(tx, actor, userId, kind === "PAYMENT" ? "Horas pagas descontadas" : "Ajuste manual aprovado", why, null, saved);
  });
}
