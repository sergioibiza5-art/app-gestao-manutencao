"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Save, Search } from "lucide-react";
import { buttonClass, inputClass } from "@/app/components/ui";
import type { ProductionEquipmentOption } from "@/lib/production-equipment";
import { saveProductionEquipment, type EquipmentSelectionResult } from "./actions";

export function ProductionEquipmentSelector({ equipment, revision, scopeId = "" }: { equipment: ProductionEquipmentOption[]; revision: string; scopeId?: string }) {
  const [selected, setSelected] = useState(() => new Set(equipment.filter(e => e.productionEnabled).map(e => e.id)));
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [result, submit, pending] = useActionState(async (previous: EquipmentSelectionResult, form: FormData): Promise<EquipmentSelectionResult> => {
    try { return await saveProductionEquipment(previous, form); }
    catch { return { error: "A ligação foi interrompida. As escolhas foram mantidas; atualiza a página para confirmar a seleção guardada." }; }
  }, {});
  const error = useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (result.error) error.current?.focus();
    if (result.success) router.refresh();
  }, [result, router]);
  const visible = equipment.filter(e => (!onlySelected || selected.has(e.id)) && `${e.code || ""} ${e.name}`.toLocaleLowerCase("pt-PT").includes(query.toLocaleLowerCase("pt-PT")));
  const dirty = equipment.some(e => e.productionEnabled !== selected.has(e.id));
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  }}>
    <input type="hidden" name="scopeId" value={scopeId} /><input type="hidden" name="revision" value={revision} />
    {[...selected].map(id => <input key={id} type="hidden" name="equipmentId" value={id} />)}
    {result.error && <p ref={error} tabIndex={-1} role="alert" className="rounded border border-rose-300/40 p-3 text-sm text-rose-200">{result.error}</p>}
    <fieldset disabled={pending} className="min-w-0 space-y-4 disabled:opacity-60">
      {!scopeId && <div className="flex flex-wrap items-end gap-3">
        <label className="grid w-full min-w-0 flex-none gap-1.5 text-sm sm:w-auto sm:flex-1"><span>Pesquisar equipamento</span><div className="relative"><Search size={16} className="absolute left-3 top-3.5 text-zinc-500" /><input className={`${inputClass} pl-9`} value={query} onChange={event => setQuery(event.target.value)} /></div></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)} className="size-4 accent-teal-300" />Apenas selecionados</label>
        <span className="py-3 text-sm font-semibold text-teal-200">{selected.size} selecionado(s)</span>
      </div>}
      <div className={scopeId ? "" : "grid max-h-[60dvh] gap-2 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 md:grid-cols-2"}>
        {visible.map(e => <label key={e.id} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-zinc-800 px-3 py-2 text-sm has-checked:border-teal-300/40 has-checked:bg-teal-300/10">
          <input type="checkbox" aria-label={`${e.code || ""} ${e.name}`.trim()} checked={selected.has(e.id)} className="size-4 shrink-0 accent-teal-300" onChange={event => { const checked = event.target.checked; setSelected(previous => { const next = new Set(previous); if (checked) next.add(e.id); else next.delete(e.id); return next; }); }} />
          <span className="min-w-0 flex-1 break-words"><span className="font-semibold">{e.code ? `${e.code} · ` : ""}{e.name}</span>{e.status !== "ACTIVE" && <span className="mt-1 block text-xs text-zinc-500">Não ativo · indisponível para novos lotes</span>}</span>
        </label>)}
        {!visible.length && <p className="p-4 text-sm text-zinc-500">Sem equipamentos para esta pesquisa.</p>}
      </div>
      <button className={buttonClass}><Save size={17} />{scopeId ? "Guardar opção de produção" : "Guardar seleção"}</button>
    </fieldset>
    {(pending || (result.success && !dirty)) && <p role="status" className="text-sm text-teal-200">{pending ? "A guardar…" : "Seleção guardada."}</p>}
  </form>;
}
