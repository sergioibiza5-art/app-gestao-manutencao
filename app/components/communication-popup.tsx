"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, MessagesSquare, X } from "lucide-react";
import { markCommunicationNoticeRead } from "@/app/imagem-comunicacao/actions";

type Notice = { id: string; title: string; body: string | null; href: string | null };
export function CommunicationPopup({ userId }: { userId: string }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  useEffect(() => {
    let disposed = false, busy = false;
    const controller = new AbortController();
    async function poll() {
      if (busy || disposed || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const response = await fetch("/api/imagem-comunicacao/notificacoes", { cache: "no-store", signal: controller.signal });
        if (response.status === 401) { if (!disposed) setNotices([]); return; }
        if (!response.ok) return;
        const data = await response.json() as { notices: Notice[] };
        if (!disposed) setNotices(data.notices);
      } catch { /* Retry on focus or the next poll. */ }
      finally { busy = false; }
    }
    void poll();
    const interval = setInterval(poll, 10000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
    return () => { disposed = true; controller.abort(); clearInterval(interval); window.removeEventListener("focus", poll); document.removeEventListener("visibilitychange", poll); };
  }, [userId]);
  async function dismiss(ids: string[]) {
    try { await markCommunicationNoticeRead(ids); setNotices(current => current.filter(n => !ids.includes(n.id))); }
    catch { /* Preserve unread alerts if acknowledgement fails. */ }
  }
  if (!notices.length) return null;
  return <section aria-label="Avisos de Imagem e Comunicação" data-testid="communication-popup" className="pointer-events-auto w-full shrink-0 rounded-lg border border-violet-400/40 bg-zinc-950 text-zinc-100 shadow-lg">
    <header className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2 font-semibold"><MessagesSquare className="shrink-0 text-violet-200" size={19} /><span className="min-w-0 flex-1" role="status" aria-live="polite">Imagem e Comunicação ({notices.length})</span><button type="button" className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-zinc-900" title="Dispensar todos os avisos de Imagem e Comunicação" aria-label="Dispensar todos os avisos de Imagem e Comunicação" onClick={() => void dismiss(notices.map(n => n.id))}><X size={17} /></button></header>
    <ul className="max-h-[45dvh] divide-y divide-zinc-800 overflow-y-auto">{notices.map(n => <li key={n.id} className="p-4">
      <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{n.title}</p><p className="mt-1 break-words text-sm text-zinc-500">{n.body}</p></div><button className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-zinc-900" type="button" title="Dispensar aviso" aria-label={`Dispensar ${n.title}`} onClick={() => void dismiss([n.id])}><X size={17} /></button></div>
      {n.href && <Link className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-teal-200" href={n.href} onClick={() => void dismiss([n.id])}><ArrowUpRight size={16} />Abrir ticket</Link>}
    </li>)}</ul>
  </section>;
}
