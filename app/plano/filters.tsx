"use client";

import { useState } from "react";
import { CalendarDays, CalendarCheck, Filter } from "lucide-react";
import { inputClass, buttonClass } from "@/app/components/ui";

export function PlanFilters({ period, date, selectedUserId, users, canViewTeam }: {
  period: "day" | "month"; date: string; selectedUserId: string | null;
  users: { id: string; name: string }[]; canViewTeam: boolean;
}) {
  const [mode, setMode] = useState(period), [value, setValue] = useState(date);
  return <form action="/plano" className="flex flex-wrap items-end gap-3" data-testid="plan-filters">
    <div role="group" aria-label="Período do plano" className="inline-flex shrink-0 rounded-lg border border-zinc-700 p-1">
      {([["day", "Dia", CalendarCheck], ["month", "Mês", CalendarDays]] as const).map(([key, label, Icon]) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)} className={`inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-semibold ${mode === key ? "bg-teal-300 text-zinc-950" : "text-zinc-300 hover:bg-zinc-800"}`}><Icon size={17} />{label}</button>)}
    </div>
    <input type="hidden" name="periodo" value={mode === "month" ? "mes" : "dia"} />
    <label className="min-w-0 flex-1 basis-full text-sm text-zinc-400 sm:basis-0 sm:max-w-52"><span className="mb-1 block">{mode === "month" ? "Mês" : "Dia"}</span><input name="date" type={mode === "month" ? "month" : "date"} min={mode === "month" ? "2000-01" : "2000-01-01"} required value={mode === "month" ? value.slice(0, 7) : value} onChange={event => setValue(event.target.value ? mode === "month" ? `${event.target.value}-01` : event.target.value : "")} className={inputClass} /></label>
    {canViewTeam && <label className="min-w-0 flex-1 basis-full text-sm text-zinc-400 sm:basis-0 sm:min-w-52 sm:max-w-xs"><span className="mb-1 block">Colaborador</span><select name="userId" defaultValue={selectedUserId ?? "ALL"} className={inputClass}><option value="ALL">Toda a equipa</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>}
    <button className={buttonClass}><Filter size={16} />Filtrar</button>
  </form>;
}
