import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { canAdminDepartments } from "@/lib/departments";
import { parseAttendance, type ImportedDay } from "@/lib/attendance-import";
import { bankLunchForDate, isJanuaryBankLunch, calculateBankDay, readIntervals, signedBankMinutes, TimeBankError, validBankDate } from "@/lib/time-bank";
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
type MappedDay = ImportedDay & { userId: string; departmentId: string; expectedRevision: number };
export type BankPreview = { id: string; people: { name: string; code: string; days: number; newDays: number; changedDays: number; sameDays: number }[]; from: string; to: string; count: number; ignored?: { codes: string[]; days: number } };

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
    if (!upload || Date.now() - upload.createdAt.getTime() > 86400000) throw new TimeBankError("Pré-visualização expirada. Volta a selecionar os ficheiros.");
    const rows = upload.payload as unknown as MappedDay[];
    if (rows.some(row => !("justifiedMinutes" in row))) throw new TimeBankError("O formato de revisão foi atualizado. Volta a pré-visualizar os ficheiros.");
    const ids = [...new Set(rows.map(r => r.userId))].sort();
    for (const id of ids) await lockPerson(tx, id);
    for (const id of ids) {
      const p = await person(tx, actor, id);
      if (rows.some(r => r.userId === id && (r.code !== p.attendanceCode || r.departmentId !== p.departmentId))) throw new TimeBankError("As atribuições da equipa mudaram. Cria uma nova pré-visualização.");
    }
    if (upload.status === "IMPORTED") return { changed: 0, same: rows.length };
    let changed = 0, same = 0;
    const profiles = await tx.timeBankProfile.findMany({ where: { userId: { in: ids } } });
    const existing = await tx.attendanceDay.findMany({ where: { userId: { in: ids }, day: { in: [...new Set(rows.map(r => r.day))] } } });
    const lookup = new Map(existing.map(d => [d.userId + ":" + d.day, d]));
    const newDays: Prisma.AttendanceDayCreateManyInput[] = [], events: Prisma.TimeBankEventCreateManyInput[] = [];
    if (rows.filter(r => { const old = lookup.get(r.userId + ":" + r.day); return old && old.rawHash !== r.rawHash; }).length > 500) throw new TimeBankError("Há mais de 500 dias alterados. Divide a importação por meses.");
    for (const row of rows) {
      const old = lookup.get(row.userId + ":" + row.day);
      if (old?.rawHash === row.rawHash) { same++; continue; }
      if ((old?.revision ?? 0) !== row.expectedRevision) throw new TimeBankError("Há dias alterados desde a pré-visualização. Volta a pré-visualizar os ficheiros.");
      const lunchMinutes = bankLunchForDate(row.day, profiles.find(p => p.userId === row.userId)?.lunchMinutes ?? null);
      const inputs = { day: row.day, intervals: row.intervals, kind: row.kind, morningOnly: false, justifiedMinutes: row.justifiedMinutes, lunchMinutes, lunchAfter: row.intervals.length > 1 ? 0 : null };
      let calculation: Prisma.InputJsonValue, proposedMinutes: number | null = null;
      try { const calc = calculateBankDay(inputs); calculation = json(calc); proposedMinutes = calc.delta; }
      catch (error) { calculation = { error: error instanceof TimeBankError ? error.message : "Picagens por rever." }; }
      const data = { raw: json(row.raw), rawHash: row.rawHash, sourceName: row.sourceName, importId: upload.id, intervals: json(row.intervals), kind: row.kind, morningOnly: false, justifiedMinutes: row.justifiedMinutes, lunchMinutes, lunchAfter: inputs.lunchAfter, notes: row.notes, status: "PENDING", calculation, proposedMinutes };
      const id = old?.id ?? randomUUID();
      if (old) await tx.attendanceDay.update({ where: { id }, data: { ...data, revision: { increment: 1 } } });
      else newDays.push({ id, ...data, userId: row.userId, day: row.day });
      events.push({ userId: row.userId, dayId: id, action: old ? "Nova origem importada" : "Picagens importadas", reason: row.sourceName, actorId: actor.id, actorName: actor.name, before: json(old ?? null), after: json({ ...data, id, day: row.day }) });
      changed++;
    }
    for (let i = 0; i < newDays.length; i += 200) await tx.attendanceDay.createMany({ data: newDays.slice(i, i + 200) });
    for (let i = 0; i < events.length; i += 200) await tx.timeBankEvent.createMany({ data: events.slice(i, i + 200) });
    await tx.attendanceUpload.update({ where: { id: upload.id }, data: { status: "IMPORTED", importedAt: new Date() } });
    return { changed, same };
  }, { timeout: 60000 });
}

export async function reviewBankDay(actor: BankActor, id: string, revision: number, inputs: { intervals: unknown; kind: string; morningOnly: boolean; justifiedMinutes?: number | null; lunchMinutes: number | null; lunchAfter: number | null; notes: string; reason: string }) {
  return getPrisma().$transaction(async tx => {
    const found = await tx.attendanceDay.findUnique({ where: { id }, select: { userId: true } });
    if (!found) throw new TimeBankError("Dia indisponível.");
    await lockPerson(tx, found.userId); await person(tx, actor, found.userId);
    const old = await tx.attendanceDay.findUniqueOrThrow({ where: { id } });
    if (old.revision !== revision) throw new TimeBankError("O dia foi alterado noutra janela. Atualiza antes de guardar.");
    const why = reason(inputs.reason);
    if (inputs.notes.length > 2000) throw new TimeBankError("Observações: máximo de 2000 caracteres.");
    const intervals = readIntervals(inputs.intervals);
    const lunchMinutes = bankLunchForDate(old.day, inputs.lunchMinutes);
    const calc = calculateBankDay({ ...inputs, intervals, lunchMinutes, day: old.day });
    const saved = await tx.attendanceDay.update({ where: { id }, data: { intervals: json(intervals), kind: inputs.kind, morningOnly: inputs.morningOnly, justifiedMinutes: inputs.justifiedMinutes ?? null, lunchMinutes, lunchAfter: inputs.lunchAfter, notes: inputs.notes, calculation: json(calc), proposedMinutes: calc.delta, status: "READY", revision: { increment: 1 } } });
    await event(tx, actor, old.userId, "Dia revisto", why, old, saved, id);
    return calc;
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
    const saved = await tx.attendanceDay.update({ where: { id }, data: { status: "REJECTED", revision: { increment: 1 } } });
    await event(tx, actor, old.userId, "Revisão rejeitada", reason(why), old, saved, id);
  });
}

async function refreshLunchDays(tx: Tx, actor: BankActor, userId: string, personalMinutes: number | null, why: string, januaryOnly = false) {
  const rows = await tx.attendanceDay.findMany({ where: { userId, status: { in: ["PENDING", "READY"] }, day: { gte: "2026-01-01", ...(januaryOnly ? { lte: "2026-01-31" } : {}) } } });
  const events: Prisma.TimeBankEventCreateManyInput[] = [];
  for (const old of rows) {
    const lunchMinutes = bankLunchForDate(old.day, personalMinutes);
    if (old.lunchMinutes === lunchMinutes) continue;
    let calculation: Prisma.InputJsonValue, proposedMinutes: number | null = null;
    try { const calc = calculateBankDay({ ...old, intervals: readIntervals(old.intervals), lunchMinutes }); calculation = json(calc); proposedMinutes = calc.delta; }
    catch (error) { if (!(error instanceof TimeBankError)) throw error; calculation = { error: error.message }; }
    const saved = await tx.attendanceDay.update({ where: { id: old.id }, data: { lunchMinutes, calculation, proposedMinutes, status: "PENDING", revision: { increment: 1 } } });
    events.push({ userId, dayId: old.id, action: "Pausa de almoço recalculada", reason: why, actorId: actor.id, actorName: actor.name, before: json(old), after: json(saved) });
  }
  for (let i = 0; i < events.length; i += 200) await tx.timeBankEvent.createMany({ data: events.slice(i, i + 200) });
  return events.length;
}

export async function reconcileJanuaryLunch(actor: BankActor, userId: string) {
  return getPrisma().$transaction(async tx => {
    await lockPerson(tx, userId); await person(tx, actor, userId);
    return refreshLunchDays(tx, actor, userId, null, "Janeiro de 2026: pausa de 1 hora definida para todos. Sem alteração de movimentos aprovados.", true);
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
    const changedDays = command === "lunch" && data.applyExisting ? await refreshLunchDays(tx, actor, userId, saved.lunchMinutes, why) : 0;
    return { changedDays };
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
    if (p.timeBankProfile?.openingThrough && day <= p.timeBankProfile.openingThrough) throw new TimeBankError("O ajuste deve ser posterior à data do saldo anterior.");
    const saved = await tx.timeBankMovement.create({ data: { requestId, userId, day, minutes, kind, reason: reason(why), actorId: actor.id, actorName: actor.name } });
    await event(tx, actor, userId, kind === "PAYMENT" ? "Horas pagas descontadas" : "Ajuste manual aprovado", why, null, saved);
  });
}
