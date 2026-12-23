"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChartNoAxesCombined, RefreshCw, X } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { inputClass } from "@/app/components/ui";
import type { EnvironmentalHistory } from "@/lib/environmental-history";

const localInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const formatTime = (timestamp: number) => new Date(timestamp).toLocaleString("pt-PT", { timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function EnvironmentalHistoryButton({ sensorId, zone, type, label }: { sensorId?: string; zone?: string; type?: string; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  const [open, setOpen] = useState(false), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [data, setData] = useState<EnvironmentalHistory | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(false), [retry, setRetry] = useState(0);
  function period(days: number) { const end = new Date(); setTo(localInput(end)); setFrom(localInput(new Date(end.getTime() - days * 86400000))); }
  useEffect(() => {
    if (!open) return;
    const start = new Date(from), end = new Date(to);
    const controller = new AbortController();
    async function load() {
      setError(""); setData(null);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || end.getTime() - start.getTime() > 31 * 86400000) { setError("Seleciona um intervalo válido, até 31 dias."); setLoading(false); return; }
      setLoading(true);
      const params = new URLSearchParams({ from: start.toISOString(), to: end.toISOString(), ...(sensorId ? { sensorId } : { zone: zone!, type: type! }) });
      try {
        const response = await fetch(`/api/ambiental/history?${params}`, { signal: controller.signal, cache: "no-store" });
        if (response.redirected) throw new Error("A sessão terminou ou não tens acesso a este histórico.");
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Não foi possível carregar o histórico.");
        if (!controller.signal.aborted) setData(result);
      } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Não foi possível carregar o histórico."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load(); return () => controller.abort();
  }, [open, from, to, sensorId, zone, type, retry]);
  function close() { dialog.current?.close(); setOpen(false); }
  return <>
    <button type="button" title={`Ver histórico de ${label}`} onClick={() => { period(1); setOpen(true); dialog.current?.showModal(); }} className="inline-flex max-w-full items-center gap-1.5 break-words text-left font-medium text-teal-700 underline decoration-teal-700/30 underline-offset-4 hover:decoration-teal-700"><span>{label}</span><ChartNoAxesCombined size={14} className="shrink-0" /></button>
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={() => setOpen(false)} onClose={() => setOpen(false)} className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-6xl overflow-y-auto rounded-lg border border-zinc-800 bg-white p-4 text-zinc-100 shadow-xl backdrop:bg-black/50 sm:p-6">
      {open && <><div className="flex items-start justify-between gap-3"><h2 id={titleId} className="min-w-0 break-words text-xl font-semibold">Histórico · {label}</h2><button type="button" onClick={close} title="Fechar" aria-label="Fechar histórico" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-zinc-300"><X size={19} /></button></div>
        <div className="my-4 flex flex-wrap items-end gap-3 border-b border-zinc-800 pb-4"><div role="group" aria-label="Período do histórico" className="flex gap-1">{[[1, "24 horas"], [7, "7 dias"], [30, "30 dias"]].map(([days, text]) => <button key={days} type="button" onClick={() => period(Number(days))} className="h-10 rounded border border-zinc-800 px-3 text-sm hover:bg-teal-50">{text}</button>)}</div><label className="min-w-0 flex-1 basis-52 text-xs">Desde<input aria-label="Histórico desde" type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} className={`${inputClass} mt-1 min-w-0`} /></label><label className="min-w-0 flex-1 basis-52 text-xs">Até<input aria-label="Histórico até" type="datetime-local" value={to} onChange={event => setTo(event.target.value)} className={`${inputClass} mt-1 min-w-0`} /></label><button type="button" title="Atualizar histórico" aria-label="Atualizar histórico" onClick={() => setRetry(value => value + 1)} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-zinc-800"><RefreshCw size={17} /></button></div>
        {loading && <p role="status" className="py-12 text-center text-sm text-zinc-500">A carregar leituras...</p>}
        {error && <p role="alert" className="py-6 text-sm text-rose-700">{error}</p>}
        {data && !data.count && <p className="py-12 text-center text-sm text-zinc-500">Sem leituras neste período.</p>}
        {data?.truncated && <p role="alert" className="mb-4 text-sm text-amber-800">Consulta parcial: são apresentadas as 60 000 leituras mais recentes. Reduz o intervalo para consultar todas.</p>}
        {data?.series.map(series => <section key={series.type} aria-label={`Gráfico de ${series.label}`} className="mb-5 min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{series.label} ({series.unit})</h3>
            <span className="text-xs tabular-nums text-zinc-500">Mín. {series.min.toLocaleString("pt-PT")} · Máx. {series.max.toLocaleString("pt-PT")} {series.unit} · {series.count.toLocaleString("pt-PT")} leituras</span>
          </div>
          <div className="h-60 w-full min-w-0 overflow-hidden" data-testid={`history-chart-${series.type}`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series.points} margin={{ top: 10, right: 12, bottom: 10, left: 0 }}>
                <CartesianGrid stroke="#e4e4e7" strokeDasharray="3 3" />
                <XAxis dataKey="timestamp" type="number" domain={["dataMin", "dataMax"]} tickFormatter={formatTime} minTickGap={45} tick={{ fontSize: 11 }} />
                <YAxis domain={["auto", "auto"]} width={48} tick={{ fontSize: 11 }} tickFormatter={value => Number(value).toLocaleString("pt-PT")} />
                <Tooltip labelFormatter={value => formatTime(Number(value))} formatter={value => `${Number(value).toLocaleString("pt-PT")} ${series.unit}`} />
                <Line type="linear" dataKey="value" name={series.label} stroke={series.type === "HUMIDITY" ? "#0369a1" : series.type === "PRESSURE" ? "#b45309" : "#0f766e"} strokeWidth={2} dot={series.count === 1} isAnimationActive={false} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>)}
        {data?.sampled && <p className="text-xs text-zinc-500">Gráfico simplificado, preservando os extremos de cada intervalo.</p>}
      </>}
    </dialog>
  </>;
}
