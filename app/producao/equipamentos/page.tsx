import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { AppShell } from "@/app/components/app-shell";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canConfigureProductionEquipment } from "@/lib/production";
import { productionEquipmentRevision } from "@/lib/production-equipment";
import { ProductionEquipmentSelector } from "./selector";

export const dynamic = "force-dynamic";
export default async function ProductionEquipmentPage() {
  const user = await requireUser();
  if (!canConfigureProductionEquipment(user)) redirect("/producao");
  const equipment = await getPrisma().equipment.findMany({ select: { id: true, name: true, code: true, status: true, productionEnabled: true }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const revision = productionEquipmentRevision(equipment);
  return <AppShell activeHref="/producao">
    <header className="flex flex-wrap items-center gap-3 border-b border-zinc-800 pb-4"><Link className="grid size-11 place-items-center rounded-md border border-zinc-700" href="/producao" title="Voltar à produção" aria-label="Voltar à produção"><ArrowLeft size={18} /></Link><h1 className="text-2xl font-semibold">Equipamentos de produção</h1></header>
    <ProductionEquipmentSelector equipment={equipment} revision={revision} />
  </AppShell>;
}
