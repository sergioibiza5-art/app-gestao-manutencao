import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink, LockKeyhole, Save, Send } from "lucide-react";
import { AppShell } from "@/app/components/app-shell";
import { buttonClass, inputClass, textareaClass } from "@/app/components/ui";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canManageCommunication, communicationNumber, communicationPath, ticketCategories, ticketPriorities, ticketStatuses, ticketStatusTone } from "@/lib/communication-tickets";
import { formatDate } from "@/lib/format";
import { formatLisbonDateTimeInput } from "@/lib/lisbon-time";
import { TicketForm } from "../ticket-form";
import { replyCommunicationTicket, updateCommunicationTicket } from "../actions";

export const dynamic = "force-dynamic";
const time = (date: Date) => new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", dateStyle: "short", timeStyle: "short" }).format(date);

export default async function TicketDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ history?: string }> }) {
  const user = await requireUser(), { id } = await params, search = await searchParams, db = getPrisma();
  const manager = canManageCommunication(user);
  const ticket = await db.communicationTicket.findFirst({
    where: { id, ...(!manager ? { requesterId: user.id } : {}) },
    include: { requester: { select: { name: true, email: true } }, assignee: { select: { id: true, name: true, active: true } } },
  });
  if (!ticket) notFound();
  const eventScope = { ticketId: id, ...(!manager ? { internal: false } : {}) };
  const total = await db.communicationTicketEvent.count({ where: eventScope });
  const historyPage = Math.min(Math.max(1, Math.floor(Number(search.history) || 1)), Math.max(1, Math.ceil(total / 50)));
  const [events, team] = await Promise.all([
    db.communicationTicketEvent.findMany({ where: eventScope, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (historyPage - 1) * 50, take: 50, include: { actor: { select: { name: true } } } }),
    manager ? db.user.findMany({ where: { active: true, productionCoordinator: false, role: { in: ["COMMUNICATION", "ADMIN"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : Promise.resolve([]),
  ]);
  const closed = ["CLOSED", "CANCELED"].includes(ticket.status);
  const meta = [
    ["Pedido por", ticket.requester.name], ["Departamento / local", ticket.department || "—"],
    ["Categoria", ticketCategories[ticket.category as keyof typeof ticketCategories]],
    ["Prioridade", ticketPriorities[ticket.priority as keyof typeof ticketPriorities]],
    ["Responsável", ticket.assignee?.name || "Por atribuir"],
    ["Criado em", time(ticket.createdAt)], ["Data pretendida", ticket.desiredAt ? formatDate(ticket.desiredAt) : "—"],
    ["Prazo acordado", ticket.dueAt ? formatDate(ticket.dueAt) : "—"],
  ];
  const quickAction = (status: string, label: string, reason: string) => <TicketForm key={`${ticket.version}-${status}`} action={updateCommunicationTicket} className="space-y-2">
    <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={ticket.version} />
    <input type="hidden" name="status" value={status} /><input type="hidden" name="reason" value={reason} />
    <button className="inline-flex min-h-11 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm">{label}</button>
  </TicketForm>;
  return <AppShell activeHref={communicationPath}>
    <header className="flex flex-wrap items-start gap-3 border-b border-zinc-800 pb-4">
      <Link href={communicationPath} className="grid size-11 shrink-0 place-items-center rounded-md border border-zinc-700" title="Voltar aos tickets" aria-label="Voltar aos tickets"><ArrowLeft size={18} /></Link>
      <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-teal-200">{communicationNumber(ticket.number)} · Imagem e Comunicação</p><h1 className="mt-1 break-words text-2xl font-semibold">{ticket.subject}</h1></div>
      <div className="w-full pl-14 sm:w-auto sm:pl-0"><span className={`inline-flex rounded border px-3 py-2 text-sm ${ticketStatusTone(ticket.status)}`}>{ticketStatuses[ticket.status as keyof typeof ticketStatuses]}</span>{manager && <a className="ml-3 inline-flex min-h-11 items-center text-sm text-teal-200 underline lg:hidden" href="#gestao-ticket">Gerir ticket</a>}</div>
    </header>
    <dl className="grid grid-cols-2 gap-4 border-b border-zinc-800 pb-5 lg:grid-cols-4">{meta.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-zinc-500">{label}</dt><dd className="mt-1 break-words text-sm font-medium">{value}</dd></div>)}</dl>
    <div className={`grid min-w-0 gap-6 ${manager ? "lg:grid-cols-[minmax(0,1fr)_320px]" : ""}`}>
      <div className="min-w-0 space-y-6">
        <section className="space-y-3 border-b border-zinc-800 pb-5"><h2 className="text-lg font-semibold">Pedido</h2><p className="whitespace-pre-wrap break-words text-sm leading-6">{ticket.description}</p>{ticket.referenceUrl && <a className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-200 underline" href={ticket.referenceUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Ficheiros / referências</a>}</section>
        {ticket.resolution && <section className="border-l-2 border-emerald-300 pl-4"><h2 className="font-semibold text-emerald-200">Resolução</h2><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{ticket.resolution}</p></section>}
        {!manager && user.role !== "BASIC" && <div className="flex flex-wrap gap-3">
          {ticket.status === "OPEN" && quickAction("CANCELED", "Cancelar pedido", "Pedido cancelado pelo requerente.")}
          {ticket.status === "RESOLVED" && quickAction("CLOSED", "Confirmar resolução e fechar", "Resolução confirmada pelo requerente.")}
          {["RESOLVED", "CLOSED"].includes(ticket.status) && quickAction("OPEN", "Reabrir ticket", "Ticket reaberto pelo requerente.")}
        </div>}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Mensagens e histórico</h2><span className="text-xs text-zinc-500">{total} registo(s)</span></div>
          {historyPage < Math.ceil(total / 50) && <Link className="inline-flex min-h-11 items-center text-sm text-teal-200 underline" href={`${communicationPath}/${id}?history=${historyPage + 1}`}>Ver registos anteriores</Link>}
          <ol className="divide-y divide-zinc-800 border-y border-zinc-800">{[...events].reverse().map(event => <li key={event.id} className={`min-w-0 py-4 ${event.internal ? "border-l-2 border-amber-300 pl-3" : ""}`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs"><span className="font-semibold">{event.actor.name}{event.internal && <span className="ml-2 inline-flex items-center gap-1 text-amber-200"><LockKeyhole size={12} />Nota interna</span>}</span><time className="text-zinc-500" dateTime={event.createdAt.toISOString()}>{time(event.createdAt)}</time></div>
            <p className="whitespace-pre-wrap break-words text-sm leading-6">{event.body}</p>
            {event.referenceUrl && <a href={event.referenceUrl} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-200 underline"><ExternalLink size={15} />Abrir ficheiro / referência</a>}
          </li>)}</ol>
          {historyPage > 1 && <Link className="inline-flex min-h-11 items-center text-sm text-teal-200 underline" href={`${communicationPath}/${id}?history=${historyPage - 1}`}>Ver registos mais recentes</Link>}
          {!closed && user.role !== "BASIC" && <TicketForm key={`reply-${ticket.version}`} action={replyCommunicationTicket} reset>
            <input type="hidden" name="id" value={id} />
            <label className="grid gap-1.5 text-sm"><span>Mensagem *</span><textarea name="body" className={textareaClass} maxLength={10000} required /></label>
            <label className="grid gap-1.5 text-sm"><span>Ligação para ficheiro / referência</span><input name="referenceUrl" type="url" maxLength={2000} placeholder="https://" className={inputClass} /></label>
            {manager && <label className="flex min-h-11 items-center gap-2 text-sm"><input className="size-4 accent-teal-300" name="internal" type="checkbox" />Nota interna · apenas equipa e Admin</label>}
            <button className={buttonClass}><Send size={17} />Enviar mensagem</button>
          </TicketForm>}
        </section>
      </div>
      {manager && <aside id="gestao-ticket" className="min-w-0 scroll-mt-24 border-t border-zinc-800 pt-5 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
        <h2 className="mb-4 text-lg font-semibold">Gestão do ticket</h2>
        <TicketForm key={`manage-${ticket.version}`} action={updateCommunicationTicket}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={ticket.version} />
          <label className="grid gap-1.5 text-sm"><span>Estado</span><select name="status" className={inputClass} defaultValue={ticket.status}>{Object.entries(ticketStatuses).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm"><span>Responsável</span><select name="assigneeId" className={inputClass} defaultValue={ticket.assigneeId || ""}><option value="">Por atribuir</option>{ticket.assignee && !team.some(u => u.id === ticket.assigneeId) && <option value={ticket.assignee.id}>{ticket.assignee.name} · indisponível</option>}{team.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm"><span>Prioridade</span><select name="priority" className={inputClass} defaultValue={ticket.priority}>{Object.entries(ticketPriorities).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm"><span>Prazo acordado</span><input name="dueAt" type="date" className={inputClass} defaultValue={ticket.dueAt ? formatLisbonDateTimeInput(ticket.dueAt).slice(0, 10) : ""} /></label>
          <label className="grid gap-1.5 text-sm"><span>Atualização / resolução *</span><textarea name="reason" className={textareaClass} maxLength={5000} required /></label>
          <button className={`${buttonClass} w-full`}><Save size={17} />Guardar alterações</button>
        </TicketForm>
      </aside>}
    </div>
  </AppShell>;
}
