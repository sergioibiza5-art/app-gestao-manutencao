"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Save, Upload, CheckCheck } from "lucide-react";
import { timeBankAction, type BankResult } from "./actions";
import type { BankPreview, PositiveBankPreview } from "@/lib/time-bank-service";
import { bankTime, bankLunchBreaks, remapBankLunchAfter, calculateBankDay, dayKinds, isJanuaryBankLunch, signedBankMinutes, type WorkSchedule, type BankDayInput, type ClockInterval } from "@/lib/time-bank";
import { buttonClass, inputClass, textareaClass } from "@/app/components/ui";

export function BankActionForm({ command, children, label = "Guardar", id, onPreview, onPositivePreview, onSuccess, onEdit }: { command: string; children: ReactNode; label?: string; id?: string; onPreview?: (preview: BankPreview) => void; onPositivePreview?: (preview: PositiveBankPreview) => void; onSuccess?: (message: string) => void; onEdit?: () => void }) {
  const router = useRouter(), ref = useRef<HTMLFormElement>(null);
  const [changed, setChanged] = useState(false);
  const [state, action, pending] = useActionState(async (previous: BankResult, form: FormData) => {
    try { const result = await timeBankAction(previous, form); if (result.preview) onPreview?.(result.preview); if (result.positivePreview) onPositivePreview?.(result.positivePreview); if (result.success) { setChanged(false); onSuccess?.(result.success); } return result; }
    catch { return { error: "A ligação falhou. Os campos foram mantidos; tenta novamente." }; }
  }, {});
  useEffect(() => {
    if (state.success) router.refresh();
    if (state.error) ref.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [state, router]);
  return <form id={id} ref={ref} className="space-y-3" onChange={() => { setChanged(true); onEdit?.(); }} onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget); onEdit?.(); startTransition(() => action(data));
  }}>
    <input type="hidden" name="command" value={command} />
    <fieldset disabled={pending} className="min-w-0 space-y-3 disabled:opacity-60">{children}<button className={buttonClass}>{command === "preview" ? <Upload size={17} /> : command.includes("approve") || command === "positive-preview" ? <CheckCheck size={17} /> : <Save size={17} />}{pending ? "A processar…" : label}</button></fieldset>
    {state.error && <p role="alert" tabIndex={-1} className="text-sm text-rose-700">{state.error}</p>}
    {state.success && !changed && <p role="status" className="text-sm text-teal-700">{state.success}</p>}
  </form>;
}

export function PositiveApprovalPanel() {
  const [preview, setPreview] = useState<PositiveBankPreview | null>(null);
  const [message, setMessage] = useState("");
  return <section aria-label="Aprovação de horas positivas" className="space-y-3 border-b border-zinc-800 py-4">
    <BankActionForm command="positive-preview" label={preview ? "Atualizar lista de horas positivas" : "Aprovar todas as positivas"} onPositivePreview={value => { setPreview(value); setMessage(""); }}><></></BankActionForm>
    {preview && (preview.count ? <div className="space-y-3">
      <h2 className="text-lg font-semibold">Confirmar aprovação de {preview.count} dias · {bankTime(preview.minutes)}</h2>
      <p className="text-sm text-zinc-500">Todos os colaboradores dos departamentos que podes gerir, de {preview.from.split("-").reverse().join("/")} a {preview.to.split("-").reverse().join("/")}, independentemente dos filtros abaixo. Apenas créditos positivos; dias com horas em falta, erros ou pausa por definir ficam de fora.</p>
      <ul className="divide-y divide-zinc-200 border-y border-zinc-200">{preview.people.map(p => <li key={p.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0"><p className="break-words font-semibold">{p.name}</p><p className="break-words text-zinc-500">{p.department}</p></div>
        <p className="self-center tabular-nums sm:text-right">{p.count} dias · <strong>{bankTime(p.minutes)}</strong> de crédito</p>
      </li>)}</ul>
      <BankActionForm key={preview.id} command="positive-approve" label="Confirmar aprovação das positivas" onSuccess={result => { setMessage(result); setPreview(null); }}><input type="hidden" name="previewId" value={preview.id} /><label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="confirmed" value="true" required className="size-4 shrink-0" />Confirmo os colaboradores e os créditos apresentados.</label></BankActionForm>
      <button type="button" className="min-h-11 text-sm text-zinc-500 underline" onClick={() => setPreview(null)}>Cancelar</button>
    </div> : <p role="status" className="text-sm text-zinc-500">Sem horas positivas por aprovar.</p>)}
    {message && <p role="status" className="text-sm text-teal-700">{message}</p>}
  </section>;
}

export function AttendanceImportPanel({ from, to, today }: { from: string; to: string; today: string }) {
  const [preview, setPreview] = useState<BankPreview | null>(null);
  const [message, setMessage] = useState("");
  return <details className="space-y-4 border-y border-zinc-800 py-3"><summary className="min-h-11 cursor-pointer py-2 font-semibold text-teal-700">Importar ficheiros iTIME</summary>
    <BankActionForm command="preview" label="Pré-visualizar importação" onEdit={() => { setPreview(null); setMessage(""); }} onPreview={value => { setMessage(""); setPreview(value); }}>
      <label className="grid gap-1 text-sm"><span>Ficheiros iTIME (Excel ou HTM)</span><input type="file" name="files" multiple accept=".xlsx,.htm,.html" required className={inputClass} /></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Importar desde</span><input type="date" name="from" defaultValue={from} max={today} required className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Importar até</span><input type="date" name="to" defaultValue={to} max={today} required className={inputClass} /></label></div>
    </BankActionForm>
    {preview && <section className="space-y-3 border-t border-zinc-800 pt-4"><h3 className="font-semibold">Pré-visualização · {preview.count} dias</h3><p className="text-sm text-zinc-500">{preview.from} a {preview.to} · Sem alterações no saldo.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Colaborador", "N.º iTIME", "Novos", "Alterados", "Iguais"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{preview.people.map(p => <tr key={p.code} className="border-t border-zinc-800"><td className="p-2">{p.name}</td><td className="p-2">{p.code}</td><td className="p-2">{p.newDays}</td><td className="p-2">{p.changedDays}</td><td className="p-2">{p.sameDays}</td></tr>)}</tbody></table></div>
      {!!preview.ignored?.codes.length && <p role="status" className="text-sm text-amber-700">Ignorados: {preview.ignored.codes.length} número(s) iTIME sem colaborador e departamento associados · {preview.ignored.days} dia(s). Números: {preview.ignored.codes.join(", ")}.</p>}
      <BankActionForm key={preview.id} command="confirm" label="Confirmar importação" onSuccess={result => { setMessage(result); setPreview(null); }}><input type="hidden" name="uploadId" value={preview.id} /><label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="confirmed" value="true" required className="size-4 shrink-0" />Confirmo os colaboradores, o período e o apuramento automático.</label></BankActionForm>
    </section>}
    {message && <p role="status" className="text-sm text-teal-700">{message}</p>}
  </details>;
}

export function PaymentForm({ userId, today, requestId }: { userId: string; today: string; requestId: string }) {
  const router = useRouter(), [request, setRequest] = useState(requestId), [message, setMessage] = useState("");
  return <>
    <BankActionForm key={request} command="payment" label="Registar horas pagas" onEdit={() => setMessage("")} onSuccess={result => { setMessage(result); setRequest(crypto.randomUUID()); router.refresh(); }}>
      <input type="hidden" name="userId" value={userId} /><input type="hidden" name="requestId" value={request} />
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Data do pagamento</span><input name="day" type="date" max={today} required defaultValue={today} className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Horas já pagas (horas:minutos)</span><input name="amount" required placeholder="09:30" pattern="[0-9]+:[0-5][0-9]" className={inputClass} /></label></div>
      <label className="grid gap-1 text-sm"><span>Referência do vencimento / comprovativo / observações</span><textarea name="reason" required maxLength={1800} className={textareaClass} /></label>
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="confirmed" value="true" required className="size-4 shrink-0" />Confirmo que estas horas já foram pagas e devem ser descontadas do banco.</label>
    </BankActionForm>
    {message && <p role="status" className="text-sm text-teal-700">{message}</p>}
  </>;
}

export function WorkScheduleForm({ userId, revision, schedules, today }: { userId: string; revision: number; schedules: WorkSchedule[]; today: string }) {
  const [selected, setSelected] = useState("");
  const [from, setFrom] = useState(today), [start, setStart] = useState(""), [end, setEnd] = useState("");
  return <BankActionForm command="schedule" label="Guardar horário habitual">
    <input type="hidden" name="userId" value={userId} /><input type="hidden" name="revision" value={revision} />
    {!!schedules.length && <label className="grid gap-1 text-sm"><span>Horário habitual</span><select className={inputClass} value={selected} onChange={e => { setSelected(e.target.value); const schedule = schedules.find(s => s.from === e.target.value); setFrom(schedule?.from ?? today); setStart(schedule?.start ?? ""); setEnd(schedule?.end ?? ""); }}><option value="">Novo horário</option>{schedules.map(s => <option key={s.from} value={s.from}>{s.from.split("-").reverse().join("/")} · {s.start}–{s.end}</option>)}</select></label>}
    <div className="grid gap-3 sm:grid-cols-3"><label className="grid min-w-0 gap-1 text-sm"><span>Válido a partir de</span><input name="from" type="date" value={from} onChange={e => setFrom(e.target.value)} required className={inputClass} readOnly={!!selected} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Entrada habitual</span><input name="start" type="time" value={start} onChange={e => setStart(e.target.value)} required className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Saída habitual</span><input name="end" type="time" value={end} onChange={e => setEnd(e.target.value)} required className={inputClass} /></label></div>
    <label className="flex min-h-11 items-center gap-3 text-sm"><input name="applyExisting" type="checkbox" value="true" defaultChecked className="size-4 shrink-0" />Recalcular os dias por validar a partir desta data</label>
    <label className="grid gap-1 text-sm"><span>Motivo</span><input name="reason" required maxLength={2000} defaultValue="Definição do horário habitual do funcionário" className={inputClass} /></label>
  </BankActionForm>;
}

export function DayReviewForm({ id, revision, input, notes, scheduleOverride = false, habitualSchedule = null }: { id: string; revision: number; input: BankDayInput; notes: string; scheduleOverride?: boolean; habitualSchedule?: Pick<WorkSchedule, "start" | "end"> | null }) {
  const januaryLunch = isJanuaryBankLunch(input.day);
  const [intervals, setIntervals] = useState<ClockInterval[]>(() => Array.from({ length: 4 }, (_, i) => input.intervals[i] || { start: "", end: "", returned: false }));
  const [kind, setKind] = useState(input.kind), [morning, setMorning] = useState(input.morningOnly);
  const [noWork, setNoWork] = useState(input.noWorkConfirmed ?? false);
  const canConfirmNoWork = ["NORMAL", "EXEMPT"].includes(kind) && ![0, 6].includes(new Date(input.day + "T12:00:00Z").getUTCDay());
  const [override, setOverride] = useState(scheduleOverride), [scheduleStart, setScheduleStart] = useState(input.scheduleStart || habitualSchedule?.start || ""), [scheduleEnd, setScheduleEnd] = useState(input.scheduleEnd || habitualSchedule?.end || "");
  const [fullExemption, setFullExemption] = useState(input.justifiedMinutes == null);
  const [justified, setJustified] = useState(input.justifiedMinutes == null ? "" : `${String(Math.floor(input.justifiedMinutes / 60)).padStart(2, "0")}:${String(input.justifiedMinutes % 60).padStart(2, "0")}`);
  const [lunch, setLunch] = useState(januaryLunch ? "60" : String(input.lunchMinutes || "")), [after, setAfter] = useState(bankLunchBreaks(input.intervals).some(b => b.after === input.lunchAfter) ? String(input.lunchAfter) : "");
  const lunchBreaks = bankLunchBreaks(intervals);
  let calculation: ReturnType<typeof calculateBankDay> | undefined, error = "";
  try { calculation = calculateBankDay({ day: input.day, intervals, kind, morningOnly: morning, noWorkConfirmed: canConfirmNoWork && noWork, justifiedMinutes: kind === "EXEMPT" && !fullExemption ? signedBankMinutes(justified) : null, lunchMinutes: lunch ? Number(lunch) : null, lunchAfter: after === "" ? null : Number(after), scheduleStart: override ? scheduleStart : habitualSchedule?.start, scheduleEnd: override ? scheduleEnd : habitualSchedule?.end }); }
  catch (e) { error = e instanceof Error ? e.message : "Dia por rever."; }
  function change(index: number, patch: Partial<ClockInterval>) {
    const next = intervals.map((item, i) => i === index ? { ...item, ...patch } : item);
    const nextAfter = remapBankLunchAfter(intervals, next, after === "" ? null : Number(after));
    setAfter(nextAfter === null ? "" : String(nextAfter));
    setIntervals(next);
    setNoWork(false);
  }
  return <BankActionForm command="review" label="Guardar revisão do dia"><input type="hidden" name="dayId" value={id} /><input type="hidden" name="revision" value={revision} />
    <fieldset className="space-y-3 border-b border-zinc-800 pb-3"><legend className="mb-2 text-sm font-semibold">Horário previsto neste dia</legend><p className="text-sm text-zinc-500">Habitual: {habitualSchedule ? `${habitualSchedule.start}–${habitualSchedule.end}` : "Por definir"}</p><label className="flex min-h-11 items-center gap-3 text-sm"><input name="scheduleOverride" type="checkbox" value="true" checked={override} onChange={e => setOverride(e.target.checked)} className="size-4 shrink-0" />Horário diferente apenas neste dia</label>{override && <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Entrada prevista neste dia</span><input name="scheduleStart" type="time" required value={scheduleStart} onChange={e => setScheduleStart(e.target.value)} className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Saída prevista neste dia</span><input name="scheduleEnd" type="time" required value={scheduleEnd} onChange={e => setScheduleEnd(e.target.value)} className={inputClass} /></label></div>}</fieldset>
    <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Tipo de dia</span><select name="kind" value={kind} onChange={e => setKind(e.target.value)} className={inputClass}>{Object.entries(dayKinds).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label><label className="flex min-h-11 items-center gap-3 self-end text-sm"><input type="checkbox" name="morningOnly" value="true" checked={morning} onChange={e => setMorning(e.target.checked)} className="size-4 shrink-0" />Apenas manhã · sem desconto de almoço</label></div>
    {kind === "EXEMPT" && <div className="grid gap-3 sm:grid-cols-2"><label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="fullExemption" value="true" checked={fullExemption} onChange={e => setFullExemption(e.target.checked)} className="size-4 shrink-0" />Ausência justificada de dia completo</label>{!fullExemption && <label className="grid min-w-0 gap-1 text-sm"><span>Duração da ausência justificada (horas:minutos)</span><input name="justified" value={justified} onChange={e => setJustified(e.target.value)} required placeholder="01:00" className={inputClass} /></label>}</div>}
    {canConfirmNoWork && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="noWorkConfirmed" value="true" checked={noWork} disabled={intervals.some(i => i.start || i.end)} onChange={e => setNoWork(e.target.checked)} className="size-4 shrink-0" />Confirmo que não trabalhou neste dia</label>}
    <fieldset className="space-y-3"><legend className="mb-2 text-sm font-semibold">Períodos de trabalho</legend>{intervals.map((interval, i) => <div key={i} className="grid gap-2 border-b border-zinc-800 pb-3 sm:grid-cols-[1fr_1fr_minmax(0,1.5fr)]"><label className="grid min-w-0 gap-1 text-sm"><span>Entrada {i + 1}</span><input type="time" name={`start${i}`} value={interval.start} onChange={e => change(i, { start: e.target.value })} className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Saída {i + 1}</span><input type="time" name={`end${i}`} value={interval.end} onChange={e => change(i, { end: e.target.value })} className={inputClass} /></label><label className="flex min-h-11 items-center gap-3 self-end text-sm"><input type="checkbox" name={`returned${i}`} value="true" checked={interval.returned} onChange={e => change(i, { returned: e.target.checked })} className="size-4 shrink-0" />Extra separado do turno</label></div>)}</fieldset>
    <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm"><span>Pausa de almoço prevista</span>{januaryLunch ? <><input readOnly value="1 hora · janeiro de 2026" className={inputClass} /><input type="hidden" name="lunchMinutes" value="60" /></> : <select name="lunchMinutes" value={lunch} onChange={e => setLunch(e.target.value)} className={inputClass}><option value="">Por definir</option><option value="30">30 minutos</option><option value="60">1 hora</option></select>}</label><label className="grid min-w-0 gap-1 text-sm"><span>Pausa de almoço registada</span><select name="lunchAfter" value={after} onChange={e => setAfter(e.target.value)} className={inputClass}><option value="">Sem pausa registada</option>{lunchBreaks.map(b => <option key={`${b.fromPeriod}:${b.toPeriod}`} value={b.after}>Entre períodos {b.fromPeriod} e {b.toPeriod}{b.start && b.end ? ` · ${b.start}–${b.end}` : ""}</option>)}</select></label></div>
    {calculation ? <dl className="grid grid-cols-2 gap-3 border-y border-zinc-800 py-3 text-sm sm:grid-cols-4">{[["Tempo efetivo", calculation.effective], ...(kind === "EXEMPT" && !fullExemption && canConfirmNoWork ? [["Horas justificadas", calculation.justifiedMinutes], ["Trabalho exigido", calculation.requiredMinutes]] : []), ["Crédito proposto", calculation.credit], ["Débito proposto", calculation.debit], ["Saldo do dia", calculation.delta]].map(([label, amount]) => <div key={String(label)}><dt className="text-zinc-500">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{bankTime(Number(amount))}</dd></div>)}{calculation.ignored > 0 && <p className="col-span-full text-zinc-500">{bankTime(calculation.ignored)} abaixo da tolerância de 10 minutos.</p>}</dl> : <p role="status" className="text-sm text-amber-700">{error}</p>}
    <label className="grid gap-1 text-sm"><span>Observações do dia</span><textarea name="notes" maxLength={2000} defaultValue={notes} className={textareaClass} /></label><label className="grid gap-1 text-sm"><span>Motivo da revisão / correção</span><input name="reason" required maxLength={2000} defaultValue="Validação das picagens e das regras do dia" className={inputClass} /></label>
  </BankActionForm>;
}
