import Link from "next/link";
import { Plus, Search, ArrowRight, Filter, RotateCw, Clock3 } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { AppShell } from "@/app/components/app-shell";
import { buttonClass, inputClass } from "@/app/components/ui";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canManageCommunication, communicationNumber, communicationPath, terminalStatuses, ticketCategories, ticketPriorities, ticketStatuses, ticketStatusTone } from "@/lib/communication-tickets";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm";

export default async function CommunicationTickets({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; assignee?: string; priority?: string; page?: string }> }) {
  const user = await requireUser(), params = await searchParams, db = getPrisma();
  const manager = canManageCommunication(user);
  const q = (params.q || "").trim().slice(0, 180);
  const defaultStatus = user.role === "ADMIN" ? "ALL" : "ACTIVE";
  const status = params.status && Object.hasOwn(ticketStatuses, params.status)
    ? params.status
    : params.status === "ALL" || params.status === "ACTIVE" ? params.status : defaultStatus;
  const priority = params.priority && Object.hasOwn(ticketPriorities, params.priority) ? params.priority : "";
  const assignee = manager && ["mine", "none"].includes(params.assignee || "") ? params.assignee : "";
  const parsedNumber = Number(q.replace(/^IC-/i, ""));
  const scope: Prisma.CommunicationTicketWhereInput = manager ? {} : { requesterId: user.id };
  const where: Prisma.CommunicationTicketWhereInput = {
    ...scope,
    ...(status === "ACTIVE" ? { status: { notIn: terminalStatuses } } : status === "ALL" ? {} : { status }),
    ...(priority ? { priority } : {}),
    ...(assignee ? { assigneeId: assignee === "mine" ? user.id : null } : {}),
    ...(q ? { OR: [
      { subject: { contains: q, mode: "insensitive" } },
      { requester: { name: { contains: q, mode: "insensitive" } } },
      ...((/^IC-\d+$/i.test(q) || /^\d+$/.test(q)) && Number.isSafeInteger(parsedNumber) && parsedNumber > 0 && parsedNumber <= 2147483647 ? [{ number: parsedNumber }] : []),
    ] } : {}),
  };
  const [total, active, mine, overdue, resolved] = await Promise.all([
    db.communicationTicket.count({ where }),
    db.communicationTicket.count({ where: { ...scope, status: { notIn: terminalStatuses } } }),
    db.communicationTicket.count({ where: { ...scope, ...(manager ? { assigneeId: user.id } : { status: "WAITING" }), status: manager ? { notIn: [...terminalStatuses, "RESOLVED"] } : "WAITING" } }),
    db.communicationTicket.count({ where: { ...scope, dueAt: { lt: new Date() }, status: { notIn: [...terminalStatuses, "RESOLVED"] } } }),
    db.communicationTicket.count({ where: { ...scope, status: "RESOLVED" } }),
  ]);
  const pages = Math.max(1, Math.ceil(total / 25)), page = Math.min(pages, Math.max(1, Math.floor(Number(params.page) || 1)));
  const tickets = await db.communicationTicket.findMany({ where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (Math.floor(page) - 1) * 25, take: 25,
    select: { id: true, number: true, subject: true, category: true, status: true, priority: true, dueAt: true, createdAt: true, updatedAt: true, requester: { select: { name: true } }, assignee: { select: { name: true } } } });
  const pageHref = (target: number) => {
    const search = new URLSearchParams({ q, status, priority, assignee: assignee || "", page: String(target) });
    return `${communicationPath}?${search}`;
  };
  return <AppShell activeHref={communicationPath}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
      <div><h1 className="text-2xl font-semibold">Imagem e Comunicação</h1><p className="mt-1 text-sm text-zinc-500">{manager ? "Gestão de tickets" : "Os meus tickets"}</p></div>
      <div className="flex flex-wrap gap-2"><Link href={communicationPath} className={secondary} title="Atualizar lista" aria-label="Atualizar lista"><RotateCw size={17} /></Link><Link href={`${communicationPath}/novo`} className={buttonClass}><Plus size={18} />Novo ticket</Link></div>
    </header>
    <dl className="grid grid-cols-2 gap-4 border-b border-zinc-800 pb-5 md:grid-cols-4">
      {[["Em aberto", active], [manager ? "Atribuídos a mim" : "Aguardam informação", mine], ["Prazo ultrapassado", overdue], ["Resolvidos", resolved]].map(([label, count]) => <div key={label}><dt className="text-sm text-zinc-500">{label}</dt><dd className={`mt-1 text-2xl font-semibold ${label === "Prazo ultrapassado" && count ? "text-rose-200" : ""}`}>{count}</dd></div>)}
    </dl>
    <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(200px,2fr)_1fr_1fr_1fr_auto]" method="get">
      <label className="grid gap-1.5 text-sm"><span>Pesquisar</span><div className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-3.5 text-zinc-500" /><input className={`${inputClass} pl-9`} name="q" defaultValue={q} placeholder="Número, assunto ou pessoa" /></div></label>
      <label className="grid gap-1.5 text-sm"><span>Estado</span><select name="status" className={inputClass} defaultValue={status}><option value="ACTIVE">Em aberto</option><option value="ALL">Todos</option>{Object.entries(ticketStatuses).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      <label className="grid gap-1.5 text-sm"><span>Prioridade</span><select name="priority" className={inputClass} defaultValue={priority}><option value="">Todas</option>{Object.entries(ticketPriorities).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      {manager && <label className="grid gap-1.5 text-sm"><span>Responsável</span><select className={inputClass} name="assignee" defaultValue={assignee}><option value="">Toda a equipa</option><option value="mine">Atribuídos a mim</option><option value="none">Por atribuir</option></select></label>}
      <div className="flex gap-2"><button className={buttonClass}><Filter size={17} />Filtrar</button><Link className={secondary} href={communicationPath}>Limpar</Link></div>
    </form>
    <section className="min-w-0 border-t border-zinc-800 pt-4">
      <div className="mb-3 flex justify-between text-sm text-zinc-500"><span>{total} ticket(s)</span><span>Página {page} de {pages}</span></div>
      <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950">
        <table className="w-full text-left text-sm md:min-w-[800px]">
          <thead className="border-b border-zinc-800 bg-zinc-900/50 text-xs text-zinc-500"><tr>{["Ticket / assunto", "Estado", "Prioridade", "Pedido por", "Responsável", "Prazo", ""].map((h, i) => <th className={`px-3 py-3 font-semibold md:px-4 ${i >= 2 && i <= 5 ? "hidden md:table-cell" : ""}`} key={h || i} scope="col">{h}</th>)}</tr></thead>
          <tbody>{tickets.map(t => <tr key={t.id} className="border-b border-zinc-800 last:border-0 hover:bg-zinc-900/30">
            <td className="max-w-xs px-3 py-4 [overflow-wrap:anywhere] md:px-4"><Link className="break-words font-semibold hover:underline" href={`${communicationPath}/${t.id}`}><span className="block text-xs text-teal-200">{communicationNumber(t.number)}</span>{t.subject}</Link><p className="mt-1 text-xs text-zinc-500">{ticketCategories[t.category as keyof typeof ticketCategories]} · {formatDate(t.createdAt)}</p><p className="mt-1 text-xs text-zinc-500 md:hidden">{ticketPriorities[t.priority as keyof typeof ticketPriorities]} · {t.requester.name}</p></td>
            <td className="px-4 py-4"><span className={`inline-flex whitespace-nowrap rounded border px-2 py-1 text-xs ${ticketStatusTone(t.status)}`}>{ticketStatuses[t.status as keyof typeof ticketStatuses]}</span></td>
            <td className={`hidden px-4 py-4 md:table-cell ${["HIGH", "CRITICAL"].includes(t.priority) ? "font-semibold text-rose-200" : ""}`}>{ticketPriorities[t.priority as keyof typeof ticketPriorities]}</td>
            <td className="hidden px-4 py-4 md:table-cell">{t.requester.name}</td><td className="hidden px-4 py-4 md:table-cell">{t.assignee?.name || "Por atribuir"}</td>
            <td className={`hidden whitespace-nowrap px-4 py-4 md:table-cell ${t.dueAt && t.dueAt < new Date() && ![...terminalStatuses, "RESOLVED"].includes(t.status) ? "text-rose-200" : "text-zinc-500"}`}>{t.dueAt ? <span className="inline-flex items-center gap-1"><Clock3 size={14} />{formatDate(t.dueAt)}</span> : "—"}</td>
            <td className="px-2 py-4 md:px-4"><Link href={`${communicationPath}/${t.id}`} className="inline-flex size-11 items-center justify-center rounded-md border border-zinc-800" title={`Abrir ${communicationNumber(t.number)}`} aria-label={`Abrir ${communicationNumber(t.number)}`}><ArrowRight size={17} /></Link></td>
          </tr>)}</tbody>
        </table>
        {!tickets.length && <p className="p-8 text-center text-sm text-zinc-500">Sem tickets para os filtros selecionados.</p>}
      </div>
      <nav aria-label="Páginas de tickets" className="mt-3 flex justify-end gap-2">{page > 1 && <Link className={secondary} href={pageHref(page - 1)}>Anterior</Link>}{page < pages && <Link className={secondary} href={pageHref(page + 1)}>Seguinte</Link>}</nav>
    </section>
  </AppShell>;
}
