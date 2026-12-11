import Link from "next/link";
import { notFound } from "next/navigation";
import { Clock3, Filter } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { bankPeriod, bankStatement } from "@/lib/time-bank-data";
import { AppShell } from "@/app/components/app-shell";
import { buttonClass, inputClass } from "@/app/components/ui";
import { BankStatement } from "@/app/departamentos/horas/statement";

export const dynamic = "force-dynamic";
export default async function PersonalTimeBank({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; page?: string }> }) {
  const actor = await requireUser(), params = await searchParams;
  let period;
  try { period = bankPeriod(params.from, params.to); } catch { notFound(); }
  const page = Math.max(1, Math.min(1000, Number(params.page) || 1));
  if (!Number.isInteger(page)) notFound();
  const data = await bankStatement(actor, actor.id, false, period, page);
  const url = (offset: number) => "/banco-horas?" + new URLSearchParams({ from: period.from, to: period.to, page: String(page + offset) });
  return <AppShell activeHref="/banco-horas"><h1 className="flex items-center gap-3 border-b border-zinc-800 pb-4 text-2xl font-semibold"><Clock3 className="shrink-0 text-teal-700" />O meu banco de horas</h1><form action="/banco-horas" className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"><label className="grid min-w-0 gap-1 text-sm"><span>Desde</span><input name="from" type="date" defaultValue={period.from} max={period.today} required className={inputClass} /></label><label className="grid min-w-0 gap-1 text-sm"><span>Até</span><input name="to" type="date" defaultValue={period.to} max={period.today} required className={inputClass} /></label><button className={buttonClass}><Filter size={17} />Consultar</button></form><BankStatement data={data} manage={false} actor={actor} today={period.today} /><nav aria-label="Páginas de dias" className="flex flex-wrap items-center justify-between gap-3"><span className="text-sm text-zinc-500">{data.count} dia(s) · Página {page} de {Math.max(1, Math.ceil(data.count / 50))}</span><div className="flex gap-4">{page > 1 && <Link className="min-h-11 py-3 text-sm text-teal-700" href={url(-1)}>Anterior</Link>}{page * 50 < data.count && <Link className="min-h-11 py-3 text-sm text-teal-700" href={url(1)}>Seguinte</Link>}</div></nav></AppShell>;
}
