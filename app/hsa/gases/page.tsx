import Link from "next/link";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import { HsaShell, Field, secondary } from "../ui";
import { inputClass, buttonClass } from "@/app/components/ui";
export const dynamic = "force-dynamic";
export default async function GasesPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string }>;
}) {
  await requireHsa();
  const q = (await searchParams)?.q?.trim() || "";
  const equipment = await getPrisma().equipment.findMany({
    where: q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
          ],
        }
      : {},
    select: {
      id: true,
      name: true,
      code: true,
      hsaProfile: {
        select: { containsGas: true, _count: { select: { circuits: true } } },
      },
    },
    orderBy: { name: "asc" },
    take: 100,
  });
  return (
    <HsaShell title="Gases fluorados">
      <form className="flex flex-wrap items-end gap-3">
        <Field label="Equipamento ou código">
          <input className={inputClass} name="q" defaultValue={q} />
        </Field>
        <button className={buttonClass}>Pesquisar</button>
      </form>
      <p className="text-sm text-zinc-500">
        {equipment.length} equipamento(s)
        {equipment.length === 100 ? " · Primeiros 100 resultados" : ""}
      </p>
      {equipment.map((e) => (
        <div
          key={e.id}
          className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 py-3"
        >
          <div className="min-w-0">
            <p className="break-words font-semibold">{e.name}</p>
            <p className="text-sm text-zinc-400">
              {e.code} ·{" "}
              {e.hsaProfile?.containsGas
                ? `${e.hsaProfile._count.circuits} circuito(s)`
                : "Sem gases fluorados assinalados"}
            </p>
          </div>
          <Link className={secondary} href={`/hsa/gases/${e.id}`}>
            Abrir
          </Link>
        </div>
      ))}
    </HsaShell>
  );
}
