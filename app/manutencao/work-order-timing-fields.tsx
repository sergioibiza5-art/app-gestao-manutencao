"use client";

import { useState } from "react";
import { inputClass } from "@/app/components/ui";
import { workOrderDuration } from "@/lib/work-order-duration";

type Props = { openedAt: string; startedAt: string; pausedAt: string; closedAt: string; validatedAt: string; totalWorkSeconds: number };
export function WorkOrderTimingFields(props: Props) {
  const [start, setStart] = useState(props.startedAt), [end, setEnd] = useState(props.closedAt);
  const [hours, setHours] = useState(String(Math.floor(Math.max(props.totalWorkSeconds, 0) / 3600)));
  const [minutes, setMinutes] = useState(String(Math.floor((Math.max(props.totalWorkSeconds, 0) % 3600) / 60)));
  const [error, setError] = useState("");
  function calculate(startedAt: string, closedAt: string) {
    const duration = workOrderDuration(startedAt, closedAt);
    setHours(duration ? String(duration.hours) : ""); setMinutes(duration ? String(duration.minutes) : "");
    setError(startedAt && closedAt && !duration ? "Confirma as datas: o fecho não pode ser anterior ao início." : "");
  }
  return <>
    <label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Aberta em</span><input type="datetime-local" name="openedAt" className={inputClass} defaultValue={props.openedAt} /></label>
    <label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Iniciada em</span><input type="datetime-local" name="startedAt" className={inputClass} value={start} onChange={event => { setStart(event.target.value); calculate(event.target.value, end); }} /></label>
    <label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Pausada em</span><input type="datetime-local" name="pausedAt" className={inputClass} defaultValue={props.pausedAt} /></label>
    <label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Fechada em</span><input type="datetime-local" name="closedAt" className={inputClass} value={end} aria-invalid={error ? true : undefined} ref={element => { element?.setCustomValidity(error); }} onChange={event => { setEnd(event.target.value); calculate(start, event.target.value); }} /></label>
    <label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Validada em</span><input type="datetime-local" name="validatedAt" className={inputClass} defaultValue={props.validatedAt} /></label>
    <div className="grid grid-cols-2 gap-2"><label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Horas</span><input type="number" min="0" name="durationHours" className={inputClass} value={hours} onChange={event => setHours(event.target.value)} /></label><label className="space-y-2"><span className="text-xs font-medium text-zinc-400">Minutos</span><input type="number" min="0" max="59" name="durationMinutes" className={inputClass} value={minutes} onChange={event => setMinutes(event.target.value)} /></label></div>
    {error && <p role="alert" className="text-sm text-rose-700 md:col-span-2">{error}</p>}
  </>;
}
