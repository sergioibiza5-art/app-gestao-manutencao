"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Save, Search } from "lucide-react";
import { saveDepartment, type DepartmentResult } from "./actions";
import { buttonClass, inputClass } from "@/app/components/ui";

export function DepartmentForm({ children, revision, label = "Guardar" }: { children: ReactNode; revision?: string; label?: string }) {
  const router = useRouter(), form = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const [state, action, pending] = useActionState(async (previous: DepartmentResult, data: FormData) => {
    try {
      const result = await saveDepartment(previous, data);
      if (result.success) setDirty(false);
      return result;
    }
    catch { return { error: "A ligação falhou. Os campos foram mantidos; tenta novamente." }; }
  }, {});
  useEffect(() => {
    if (state.success) router.refresh();
    if (state.error) form.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [state, router]);
  return <form ref={form} onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }} onChange={() => setDirty(true)} className="space-y-3">
    {revision && <input type="hidden" name="revision" value={revision} />}
    <fieldset disabled={pending} className="min-w-0 space-y-3">{children}<button className={buttonClass} disabled={pending}><Save size={16} />{pending ? "A guardar…" : label}</button></fieldset>
    {state.error && <p role="alert" tabIndex={-1} className="text-sm text-rose-700">{state.error}</p>}
    {state.success && !dirty && <p role="status" className="text-sm text-teal-700">Guardado.</p>}
  </form>;
}

type Member = { id: string; name: string; username: string | null; active: boolean; departmentId: string | null; attendanceCode: string | null; revision: string };
export function DepartmentMembers({ members, departments }: { members: Member[]; departments: { id: string; name: string }[] }) {
  const [query, setQuery] = useState(""), [filter, setFilter] = useState("all");
  const visible = members.filter(m => `${m.name} ${m.username || ""} ${m.attendanceCode || ""}`.toLocaleLowerCase("pt-PT").includes(query.toLocaleLowerCase("pt-PT")) && (filter === "all" || (filter === "none" ? !m.departmentId : m.departmentId === filter)));
  return <section className="space-y-4 border-t border-zinc-800 pt-5">
    <h2 className="text-lg font-semibold">Atribuir colaboradores</h2>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)]"><label className="grid min-w-0 gap-1 text-sm"><span className="inline-flex items-center gap-2"><Search size={16} />Pesquisar colaborador</span><input value={query} onChange={e => setQuery(e.target.value)} className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Departamento</span><select className={inputClass} value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Todos</option><option value="none">Sem departamento</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>
    <p className="text-sm text-zinc-500">{visible.length} colaborador(es)</p>
    <ul className="divide-y divide-zinc-800">{visible.map(m => <li key={`${m.id}:${m.revision}`} className="py-4"><div className="mb-3"><h3 className="break-words font-semibold">{m.name}</h3><p className="text-xs text-zinc-500">{m.username || "Sem utilizador de posto"}{!m.active && " · Inativo"}</p></div><DepartmentForm revision={m.revision} label="Guardar atribuição"><input type="hidden" name="command" value="member" /><input type="hidden" name="id" value={m.id} /><div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Departamento de {m.name}</span><select name="departmentId" defaultValue={m.departmentId || ""} className={inputClass}><option value="">Sem departamento</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label className="grid min-w-0 gap-1 text-sm"><span>N.º iTIME de {m.name}</span><input name="attendanceCode" maxLength={40} defaultValue={m.attendanceCode || ""} className={inputClass} /></label></div></DepartmentForm></li>)}</ul>
    {!visible.length && <p className="py-4 text-sm text-zinc-500">Sem colaboradores para esta pesquisa.</p>}
  </section>;
}
