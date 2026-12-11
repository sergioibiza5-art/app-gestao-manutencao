import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, Clock3, Filter } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canAccessDepartments } from "@/lib/department-data";
import { bankPeriod, bankStatement, bankTeam } from "@/lib/time-bank-data";
import { bankTime } from "@/lib/time-bank";
import { AppShell } from "@/app/components/app-shell";
import { buttonClass, inputClass } from "@/app/components/ui";
import { AttendanceImportPanel, PositiveApprovalPanel } from "./forms";
import { BankStatement } from "./statement";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export default async function DepartmentHoursPage({ searchParams }: { searchParams: Promise<{ pessoa?: string; from?: string; to?: string; page?: string; vista?: string }> }) {
  const actor = await requireUser();
  if (!await canAccessDepartments(actor)) redirect("/banco-horas");
  const params = await searchParams;
  let period;
  try { period = bankPeriod(params.from, params.to); } catch { notFound(); }
  const team = await bankTeam(actor), selected = params.pessoa || team[0]?.id;
  if (selected && !team.some(p => p.id === selected)) notFound();
  const page = Math.max(1, Math.min(1000, Number(params.page) || 1));
  if (!Number.isInteger(page)) notFound();
  const view = params.vista === "todos" || params.vista === "configurar" ? params.vista : "pendentes";
  const pendingOnly = view === "pendentes", configurationOnly = view === "configurar";
  const data = selected ? await bankStatement(actor, selected, true, period, page, pendingOnly, configurationOnly) : null;
  const url = (offset: number) => "/departamentos/horas?" + new URLSearchParams({ pessoa: selected || "", from: period.from, to: period.to, page: String(page + offset), vista: view });
  const viewUrl = (vista: string) => "/departamentos/horas?" + new URLSearchParams({ pessoa: selected || "", from: period.from, to: period.to, vista });
  return <AppShell activeHref="/departamentos">
    <header className="space-y-3 border-b border-zinc-800 pb-4"><Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href="/departamentos"><ArrowLeft size={17} />Departamentos</Link><h1 className="flex items-center gap-3 text-2xl font-semibold"><Clock3 className="shrink-0 text-teal-700" />Banco de horas da equipa</h1></header>
    <PositiveApprovalPanel />
    <AttendanceImportPanel from={period.from} to={period.to} today={period.today} />
    {!!team.length && <nav aria-label="Vista dos dias" className="flex flex-wrap gap-4 border-b border-zinc-800">{[{ value: "pendentes", label: "Por validar" }, { value: "configurar", label: "Pausa por definir" }, { value: "todos", label: "Todos os dias" }].map(item => <Link key={item.value} aria-current={view === item.value ? "page" : undefined} className={`inline-flex min-h-11 items-center border-b-2 px-2 text-sm ${view === item.value ? "border-teal-700 font-semibold text-teal-700" : "border-transparent text-zinc-500"}`} href={viewUrl(item.value)}>{item.label}</Link>)}</nav>}
    <section className="space-y-3"><h2 className="text-lg font-semibold">Resumo por colaborador</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Colaborador", "Departamento", "Almoço desde fev. 2026", "Disponível", "Por validar"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{team.map(p => <tr key={p.id} className="border-t border-zinc-800"><td className="p-2"><Link className="inline-flex min-h-11 items-center font-medium text-teal-700" href={"/departamentos/horas?" + new URLSearchParams({ pessoa: p.id, from: period.from, to: period.to, vista: view }) + "#bank-schedule"}>{p.name}</Link></td><td className="p-2">{p.department?.name}</td><td className="whitespace-nowrap p-2">{p.timeBankProfile?.lunchMinutes ? `${p.timeBankProfile.lunchMinutes} min` : "Por definir"}</td><td className="whitespace-nowrap p-2 font-semibold tabular-nums">{p.available === null ? "Saldo anterior em falta" : bankTime(p.available)}</td><td className="p-2">{p._count.attendanceDays}</td></tr>)}</tbody></table></div>{!team.length && <p className="text-sm text-zinc-500">Sem colaboradores atribuídos aos teus departamentos.</p>}</section>
    {!!team.length && <form action="/departamentos/horas" className="grid items-end gap-3 border-y border-zinc-800 py-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_1fr_1fr_auto]"><input type="hidden" name="vista" value={view} /><label className="grid min-w-0 gap-1 text-sm"><span>Colaborador</span><select name="pessoa" defaultValue={selected} className={inputClass}>{team.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="grid min-w-0 gap-1 text-sm"><span>Desde</span><input type="date" name="from" defaultValue={period.from} max={period.today} required className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Até</span><input type="date" name="to" defaultValue={period.to} max={period.today} required className={inputClass} /></label><button className={buttonClass}><Filter size={17} />Consultar</button></form>}
    {data && <><BankStatement data={data} manage actor={actor} today={period.today} /><nav aria-label="Páginas de dias" className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4"><span className="text-sm text-zinc-500">{data.count} dia(s) · Página {page} de {Math.max(1, Math.ceil(data.count / 50))}</span><div className="flex gap-4">{page > 1 && <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href={url(-1)}><ArrowLeft size={16} />Anterior</Link>}{page * 50 < data.count && <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href={url(1)}>Seguinte<ArrowRight size={16} /></Link>}</div></nav></>}
  </AppShell>;
}
