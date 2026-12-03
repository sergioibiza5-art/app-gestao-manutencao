import Link from "next/link";
import { CalendarCheck, AlertTriangle } from "lucide-react";
import { requireHsa } from "@/lib/hsa-auth";
import {
  hsaCircuits,
  hsaDueItems,
  hsaLeakAlerts,
  hsaAlertDueItems,
} from "@/lib/hsa-data";
import { formatDate } from "@/lib/format";
import { HsaShell, secondary } from "./ui";
export const dynamic = "force-dynamic";
export default async function HsaPage() {
  await requireHsa();
  const circuits = await hsaCircuits(),
    items = [
      ...hsaDueItems(circuits),
      ...hsaAlertDueItems(await hsaLeakAlerts()),
    ].sort((a, b) => a.due.valueOf() - b.due.valueOf()),
    now = new Date();
  return (
    <HsaShell title="HSA">
      <div className="grid gap-3 border-b border-zinc-800 pb-5 sm:grid-cols-3">
        {[
          [
            "Circuitos ativos",
            circuits.filter((c) => c.active && c.profile.containsGas).length,
          ],
          [
            "Prazos vencidos / ações pendentes",
            items.filter((i) => i.urgent || i.due < now).length,
          ],
          [
            "Próximos 30 dias",
            items.filter((i) => !i.urgent && i.due >= now).length,
          ],
        ].map(([label, n]) => (
          <div key={label} className="space-y-1">
            <p className="text-sm text-zinc-400">{label}</p>
            <p className="text-2xl font-semibold">{n}</p>
          </div>
        ))}
      </div>
      <section>
        <h2 className="mb-3 text-lg font-semibold">Prazos e pendências</h2>
        {!items.length && (
          <p className="py-8 text-zinc-400">
            Sem pendências nos circuitos registados.
          </p>
        )}
        {items.map((i) => (
          <div
            key={i.circuitId + i.key}
            className="flex flex-wrap items-center gap-3 border-b border-zinc-800 py-3"
          >
            {i.urgent || i.due < now ? (
              <AlertTriangle className="text-amber-300" size={20} />
            ) : (
              <CalendarCheck size={20} />
            )}
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{i.title}</p>
              <p className="text-sm text-zinc-400">{formatDate(i.due)}</p>
            </div>
            <Link className={secondary} href={`/hsa/gases/${i.equipmentId}`}>
              Abrir equipamento
            </Link>
          </div>
        ))}
      </section>
    </HsaShell>
  );
}
