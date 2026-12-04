"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canManageCommunication, communicationPath, requesterTicketTransition, managerTicketTransition, ticketCategories, ticketPriorities, ticketStatuses, type CommunicationFormState } from "@/lib/communication-tickets";
import { queueCommunicationNotice, deliverCommunicationNotices } from "@/lib/communication-notifications";
import { formatLisbonDateTimeInput, parseLisbonDateTimeInput } from "@/lib/lisbon-time";

class TicketError extends Error {}
const text = (form: FormData, key: string, max = 5000) => {
  const value = String(form.get(key) || "").trim();
  if (value.length > max) throw new TicketError(`O campo excede o limite de ${max} caracteres.`);
  return value;
};
function required(form: FormData, key: string, max: number) {
  const value = text(form, key, max);
  if (!value) throw new TicketError("Preenche os campos obrigatórios.");
  return value;
}
function choice<T extends string>(form: FormData, key: string, values: Record<T, string>): T {
  const value = text(form, key, 40);
  if (!Object.hasOwn(values, value)) throw new TicketError("Seleciona uma opção válida.");
  return value as T;
}
function link(form: FormData) {
  const value = text(form, "referenceUrl", 2000);
  if (value) {
    let url: URL;
    try { url = new URL(value); } catch { throw new TicketError("A ligação deve ser um endereço HTTPS válido."); }
    if (url.protocol !== "https:" || url.username || url.password) throw new TicketError("Usa uma ligação HTTPS sem credenciais.");
  }
  return value;
}
function date(form: FormData, key: string) {
  const value = text(form, key, 10);
  if (!value) return null;
  const parsed = parseLisbonDateTimeInput(value + "T23:59");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !parsed || formatLisbonDateTimeInput(parsed).slice(0, 10) !== value) throw new TicketError("Data inválida.");
  return parsed;
}
function failure(error: unknown): CommunicationFormState {
  if (!(error instanceof TicketError)) console.error("Falha ao guardar ticket I&C", error instanceof Error ? error.name : "unknown");
  return { error: error instanceof TicketError ? error.message : "Não foi possível guardar. Os dados preenchidos foram mantidos; tenta novamente." };
}
function refresh(id: string) {
  revalidatePath(communicationPath);
  revalidatePath(`${communicationPath}/${id}`);
}

export async function createCommunicationTicket(_state: CommunicationFormState, form: FormData): Promise<CommunicationFormState> {
  const user = await requireUser();
  try {
    const requestKey = required(form, "requestKey", 80);
    if (!/^[\w-]{16,80}$/.test(requestKey)) throw new TicketError("Reabre o formulário para iniciar um novo pedido.");
    const data = {
      subject: required(form, "subject", 180), description: required(form, "description", 10000),
      category: choice(form, "category", ticketCategories), priority: choice(form, "priority", ticketPriorities),
      department: text(form, "department", 120), desiredAt: date(form, "desiredAt"), referenceUrl: link(form),
    };
    const result = await getPrisma().$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id + requestKey}))`;
      const existing = await tx.communicationTicket.findUnique({ where: { requesterId_requestKey: { requesterId: user.id, requestKey } } });
      if (existing) return { id: existing.id, eventId: null };
      const ticket = await tx.communicationTicket.create({ data: { ...data, requestKey, requesterId: user.id } });
      const event = await tx.communicationTicketEvent.create({ data: { ticketId: ticket.id, actorId: user.id, kind: "CREATED", body: "Ticket criado." } });
      await queueCommunicationNotice(tx, ticket, event.id, "NEW");
      return { id: ticket.id, eventId: event.id };
    });
    refresh(result.id);
    if (result.eventId) after(() => deliverCommunicationNotices({ eventId: result.eventId! }).then(() => undefined));
    return { success: true, href: `${communicationPath}/${result.id}` };
  } catch (error) { return failure(error); }
}

export async function updateCommunicationTicket(_state: CommunicationFormState, form: FormData): Promise<CommunicationFormState> {
  const user = await requireUser();
  try {
    if (user.role === "BASIC") throw new TicketError("O perfil Utilizador base apenas permite criar e consultar os próprios pedidos.");
    const id = required(form, "id", 80), version = Number(form.get("version"));
    const result = await getPrisma().$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"ic-ticket/" + id}))`;
      const ticket = await tx.communicationTicket.findUnique({ where: { id }, include: { assignee: { select: { name: true } } } });
      const manager = canManageCommunication(user);
      if (!ticket || (!manager && ticket.requesterId !== user.id)) throw new TicketError("Ticket indisponível.");
      if (version !== ticket.version) throw new TicketError("O ticket foi alterado entretanto. Atualiza a página antes de guardar.");
      const status = choice(form, "status", ticketStatuses);
      if (!manager && !requesterTicketTransition(ticket.status, status)) throw new TicketError("Não tens permissão para esta alteração.");
      if (manager && status === "CLOSED" && !["RESOLVED", "CLOSED"].includes(ticket.status)) throw new TicketError("Resolve o ticket antes de o fechar.");
      if (manager && !managerTicketTransition(ticket.status, status)) throw new TicketError("Transição inválida. Reabre um ticket terminado antes de iniciar novo trabalho.");
      const reason = required(form, "reason", 5000);
      const assigneeId = manager ? text(form, "assigneeId", 80) || null : ticket.assigneeId;
      const assignee = assigneeId ? await tx.user.findFirst({ where: { id: assigneeId, active: true, productionCoordinator: false, role: { in: ["ADMIN", "COMMUNICATION"] } }, select: { name: true } }) : null;
      if (assigneeId && !assignee && assigneeId !== ticket.assigneeId) throw new TicketError("Seleciona um responsável ativo da equipa de Imagem e Comunicação.");
      const priority = manager ? choice(form, "priority", ticketPriorities) : ticket.priority;
      const dueAt = manager ? date(form, "dueAt") : ticket.dueAt;
      const resolution = status === "RESOLVED" && ticket.status !== status ? reason : ticket.resolution;
      const reopened = status === "OPEN" && ticket.status !== "OPEN";
      const afterTicket = await tx.communicationTicket.update({ where: { id }, data: {
        status, priority, assigneeId, dueAt, resolution: reopened ? "" : resolution,
        version: { increment: 1 },
        resolvedAt: reopened ? null : status === "RESOLVED" && ticket.status !== status ? new Date() : ticket.resolvedAt,
        closedAt: ["CLOSED", "CANCELED"].includes(status) ? ticket.closedAt || new Date() : null,
      } });
      const changes = [
        ticket.status !== status ? `Estado: ${ticketStatuses[ticket.status as keyof typeof ticketStatuses]} → ${ticketStatuses[status]}` : "",
        ticket.priority !== priority ? `Prioridade: ${ticketPriorities[priority as keyof typeof ticketPriorities]}` : "",
        ticket.assigneeId !== assigneeId ? `Responsável: ${assignee?.name || "Por atribuir"}` : "",
        ticket.dueAt?.getTime() !== dueAt?.getTime() ? `Prazo: ${dueAt ? formatLisbonDateTimeInput(dueAt).slice(0, 10) : "Sem prazo"}` : "",
      ].filter(Boolean);
      if (!changes.length) throw new TicketError("Não existem alterações para guardar.");
      const event = await tx.communicationTicketEvent.create({ data: {
        ticketId: id, actorId: user.id, kind: "UPDATED", body: `${changes.join("\n")}\n\n${reason}`,
        changes: { before: { status: ticket.status, priority: ticket.priority, assigneeId: ticket.assigneeId, dueAt: ticket.dueAt?.toISOString() || null }, after: { status, priority, assigneeId, dueAt: dueAt?.toISOString() || null } },
      } });
      const resolved = status === "RESOLVED" && ticket.status !== status;
      if (resolved) await queueCommunicationNotice(tx, afterTicket, event.id, "RESOLVED");
      return { eventId: event.id, resolved };
    });
    refresh(id);
    if (result.resolved) after(() => deliverCommunicationNotices({ eventId: result.eventId }).then(() => undefined));
    return { success: true };
  } catch (error) { return failure(error); }
}

export async function replyCommunicationTicket(_state: CommunicationFormState, form: FormData): Promise<CommunicationFormState> {
  const user = await requireUser();
  try {
    if (user.role === "BASIC") throw new TicketError("O perfil Utilizador base apenas permite criar e consultar os próprios pedidos.");
    const id = required(form, "id", 80), body = required(form, "body", 10000), referenceUrl = link(form);
    const internal = form.get("internal") === "on";
    await getPrisma().$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"ic-ticket/" + id}))`;
      const ticket = await tx.communicationTicket.findUnique({ where: { id } });
      const manager = canManageCommunication(user);
      if (!ticket || (!manager && ticket.requesterId !== user.id) || (internal && !manager)) throw new TicketError("Não tens permissão para responder neste ticket.");
      if (["CLOSED", "CANCELED"].includes(ticket.status)) throw new TicketError("Reabre o ticket antes de responder.");
      await tx.communicationTicketEvent.create({ data: { ticketId: id, actorId: user.id, kind: "MESSAGE", body, internal, referenceUrl } });
      await tx.communicationTicket.update({ where: { id }, data: { version: { increment: 1 } } });
    });
    refresh(id);
    return { success: true };
  } catch (error) { return failure(error); }
}

export async function markCommunicationNoticeRead(ids: string[]) {
  const user = await requireUser();
  if (!Array.isArray(ids) || ids.length > 20 || ids.some(id => typeof id !== "string" || id.length > 80)) return;
  await getPrisma().notification.updateMany({ where: { id: { in: ids }, userId: user.id, communicationNotice: { isNot: null } }, data: { readAt: new Date() } });
}
