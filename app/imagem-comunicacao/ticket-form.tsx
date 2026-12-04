"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { CommunicationFormState } from "@/lib/communication-tickets";

export function TicketForm({ action, children, reset = false, className = "space-y-4" }: {
  action: (state: CommunicationFormState, data: FormData) => Promise<CommunicationFormState>;
  children: ReactNode;
  reset?: boolean;
  className?: string;
}) {
  const [state, submit, pending] = useActionState(async (previous: CommunicationFormState, data: FormData) => {
    try { return await action(previous, data); }
    catch { return { error: "A ligação foi interrompida. Os campos foram mantidos. Verifica o ticket antes de repetir o envio." }; }
  }, {});
  const ref = useRef<HTMLFormElement>(null), error = useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (state.error) { error.current?.focus(); return; }
    if (!state.success) return;
    if (state.href) router.push(state.href);
    else {
      if (reset) ref.current?.reset();
      router.refresh();
    }
  }, [state, reset, router]);
  return <form ref={ref} className={className} onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }}>
    {state.error && <p ref={error} role="alert" tabIndex={-1} className="rounded-md border border-rose-300/40 bg-rose-300/10 p-3 text-sm text-rose-200">{state.error}</p>}
    <fieldset disabled={pending} className="min-w-0 space-y-4 disabled:opacity-60">{children}</fieldset>
    {(pending || state.success) && <p role="status" className="text-sm text-teal-200">{pending ? "A guardar…" : "Guardado."}</p>}
  </form>;
}
