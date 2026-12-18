import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, ClipboardCheck, Clock3, Filter } from "lucide-react";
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
  const team = await bankTeam(actor), selected = params.pessoa || null;
  if (selected && !team.some(p => p.id === selected)) notFound();
  const page = Math.max(1, Math.min(1000, Number(params.page) || 1));
  if (!Number.isInteger(page)) notFound();
  const view = params.vista === "todos" || params.vista === "configurar" ? params.vista : "pendentes";
  const pendingOnly = view === "pendentes", configurationOnly = view === "configurar";
  const data = selected ? await bankStatement(actor, selected, true, period, page, pendingOnly, configurationOnly) : null;
  const url = (offset: number) => "/departamentos/horas?" + new URLSearchParams({ pessoa: selected || "", from: period.from, to: period.to, page: String(page + offset), vista: view }) + "#bank-validation";
  const viewUrl = (vista: string) => "/departamentos/horas?" + new URLSearchParams({ pessoa: selected || "", from: period.from, to: period.to, vista }) + "#bank-validation";
  const personUrl = (id: string, vista = view) => "/departamentos/horas?" + new URLSearchParams({ pessoa: id, from: period.from, to: period.to, vista }) + "#bank-validation";
  const teamUrl = "/departamentos/horas?" + new URLSearchParams({ from: period.from, to: period.to, vista: view }) + "#bank-team";
  return <AppShell activeHref="/departamentos">
    <header className="space-y-3 border-b border-zinc-800 pb-4"><Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href="/departamentos"><ArrowLeft size={17} />Departamentos</Link><h1 className="flex items-center gap-3 text-2xl font-semibold"><Clock3 className="shrink-0 text-teal-700" />Banco de horas da equipa</h1></header>
    <PositiveApprovalPanel />
    <AttendanceImportPanel from={period.from} to={period.to} today={period.today} />
    {!!team.length && <form key={[selected, period.from, period.to].join(":")} id="bank-filters" action="/departamentos/horas#bank-validation" className="grid scroll-mt-24 items-end gap-3 border-y border-zinc-800 py-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_1fr_1fr_auto]"><input type="hidden" name="vista" value={view} /><label className="grid min-w-0 gap-1 text-sm"><span>Colaborador</span><select name="pessoa" defaultValue={selected || ""} required className={inputClass}><option value="" disabled>Selecionar colaborador</option>{team.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="grid min-w-0 gap-1 text-sm"><span>Desde</span><input type="date" name="from" defaultValue={period.from} max={period.today} required className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Até</span><input type="date" name="to" defaultValue={period.to} max={period.today} required className={inputClass} /></label><button className={buttonClass}><Filter size={17} />Consultar</button></form>}
    {!selected && <section id="bank-team" className="scroll-mt-24 space-y-3"><h2 className="text-lg font-semibold">Resumo por colaborador</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Colaborador", "Departamento", "Almoço desde fev. 2026", "Disponível", "Por validar", "Ações"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{team.map(p => <tr key={p.id} className="border-t border-zinc-800"><td className="p-2"><Link className="inline-flex min-h-11 items-center font-medium text-teal-700" href={personUrl(p.id)}>{p.name}</Link></td><td className="p-2">{p.department?.name}</td><td className="whitespace-nowrap p-2">{p.timeBankProfile?.lunchMinutes ? `${p.timeBankProfile.lunchMinutes} min` : "Por definir"}</td><td className="whitespace-nowrap p-2 font-semibold tabular-nums">{p.available === null ? "Saldo anterior em falta" : bankTime(p.available)}</td><td className="p-2"><Link className="inline-flex min-h-11 items-center text-teal-700" aria-label={`Dias por validar de ${p.name}: ${p._count.attendanceDays}`} href={personUrl(p.id, "pendentes")}>{p._count.attendanceDays}</Link></td><td className="p-2"><Link className={`${buttonClass} whitespace-nowrap`} aria-label={`Validar horas de ${p.name}`} href={personUrl(p.id, "pendentes")}><ClipboardCheck size={17} />Validar horas</Link></td></tr>)}</tbody></table></div>{!team.length && <p className="py-4 text-sm text-zinc-500">Sem colaboradores atribuídos aos teus departamentos.</p>}</section>}
    {data && <>
      <nav aria-label="Vista dos dias" className="flex flex-wrap items-center gap-4 border-b border-zinc-800"><Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href={teamUrl}><ArrowLeft size={16} />Voltar à equipa</Link>{[{ value: "pendentes", label: "Por validar" }, { value: "configurar", label: "Pausa por definir" }, { value: "todos", label: "Todos os dias" }].map(item => <Link key={item.value} aria-current={view === item.value ? "page" : undefined} className={`inline-flex min-h-11 items-center border-b-2 px-2 text-sm ${view === item.value ? "border-teal-700 font-semibold text-teal-700" : "border-transparent text-zinc-500"}`} href={viewUrl(item.value)}>{item.label}</Link>)}</nav>
      <BankStatement key={selected} data={data} manage actor={actor} today={period.today} />
      <nav aria-label="Páginas de dias" className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4"><span className="text-sm text-zinc-500">{data.count} dia(s) · Página {page} de {Math.max(1, Math.ceil(data.count / 50))}</span><div className="flex gap-4">{page > 1 && <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href={url(-1)}><ArrowLeft size={16} />Anterior</Link>}{page * 50 < data.count && <Link className="inline-flex min-h-11 items-center gap-2 text-sm text-teal-700" href={url(1)}>Seguinte<ArrowRight size={16} /></Link>}</div></nav>
    </>}
  </AppShell>;
}
