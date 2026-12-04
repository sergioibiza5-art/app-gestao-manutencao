import Link from "next/link";
import { randomUUID } from "node:crypto";
import { ArrowLeft, Send } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { AppShell } from "@/app/components/app-shell";
import { buttonClass, inputClass, textareaClass } from "@/app/components/ui";
import { communicationPath, ticketCategories, ticketPriorities } from "@/lib/communication-tickets";
import { TicketForm } from "../ticket-form";
import { createCommunicationTicket } from "../actions";

export const dynamic = "force-dynamic";
export default async function NewTicket() {
  await requireUser();
  return <AppShell activeHref={communicationPath}>
    <header className="flex flex-wrap items-center gap-3 border-b border-zinc-800 pb-4"><Link href={communicationPath} className="grid size-11 place-items-center rounded-md border border-zinc-700" title="Voltar aos tickets" aria-label="Voltar aos tickets"><ArrowLeft size={18} /></Link><h1 className="text-2xl font-semibold">Novo ticket · Imagem e Comunicação</h1></header>
    <div className="w-full max-w-3xl py-2">
      <TicketForm action={createCommunicationTicket}>
        <input type="hidden" name="requestKey" value={randomUUID()} />
        <label className="grid gap-1.5 text-sm"><span>Assunto *</span><input name="subject" className={inputClass} maxLength={180} required /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm"><span>Categoria *</span><select name="category" className={inputClass} defaultValue="OTHER">{Object.entries(ticketCategories).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm"><span>Prioridade *</span><select name="priority" className={inputClass} defaultValue="NORMAL">{Object.entries(ticketPriorities).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm"><span>Departamento / local</span><input name="department" maxLength={120} className={inputClass} /></label>
          <label className="grid gap-1.5 text-sm"><span>Data pretendida</span><input name="desiredAt" type="date" className={inputClass} /></label>
        </div>
        <label className="grid gap-1.5 text-sm"><span>Descrição do pedido *</span><textarea name="description" required maxLength={10000} className={`${textareaClass} min-h-44`} /></label>
        <label className="grid gap-1.5 text-sm"><span>Ligação para ficheiros / referências</span><input name="referenceUrl" type="url" maxLength={2000} placeholder="https://" className={inputClass} /></label>
        <div className="flex gap-3"><button className={buttonClass}><Send size={17} />Criar ticket</button><Link className="inline-flex min-h-11 items-center px-3 text-sm" href={communicationPath}>Cancelar</Link></div>
      </TicketForm>
    </div>
  </AppShell>;
}
