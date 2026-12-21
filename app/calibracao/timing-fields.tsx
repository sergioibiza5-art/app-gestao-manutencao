"use client";

import { useState } from "react";
import { inputClass } from "@/app/components/ui";
import { calibrationPeriodicities } from "@/lib/calibration-description";
import { calculatedCalibrationValidity } from "@/lib/calibration-validity";

export function CalibrationTimingFields({ calibrationDate = "", periodicity = "", nextDueDate = "", manual = false }: { calibrationDate?: string; periodicity?: string | null; nextDueDate?: string; manual?: boolean }) {
  const [date, setDate] = useState(calibrationDate), [period, setPeriod] = useState(periodicity || "");
  const [isManual, setManual] = useState(manual), [manualDate, setManualDate] = useState(nextDueDate);
  const calculated = calculatedCalibrationValidity(date, period), due = isManual ? manualDate : calculated;
  const options = period && !calibrationPeriodicities.includes(period) ? [...calibrationPeriodicities, period] : calibrationPeriodicities;
  return <div className="grid gap-3 sm:grid-cols-3 md:col-span-2">
    <input type="hidden" name="nextDueDateMode" value={isManual ? "manual" : "auto"} />
    <label className="grid content-start gap-1 text-sm"><span>Periodicidade</span><select name="periodicity" aria-label="Periodicidade" value={period} onChange={event => setPeriod(event.target.value)} className={inputClass}><option value="">Por definir</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
    <label className="grid content-start gap-1 text-sm"><span>Data da calibração</span><input name="calibrationDate" type="date" value={date} onChange={event => setDate(event.target.value)} className={inputClass} /></label>
    <div className="grid content-start gap-1 text-sm"><label className="grid gap-1"><span>Próxima validade</span><input name="nextDueDate" type="date" value={due} onChange={event => { setManualDate(event.target.value); setManual(true); }} className={inputClass} /></label><label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={isManual} onChange={event => { if (event.target.checked) setManualDate(due); setManual(event.target.checked); }} className="size-4 shrink-0" />Data manual</label></div>
  </div>;
}
