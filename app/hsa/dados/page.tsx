import Link from "next/link";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import { chemicalTypes } from "@/lib/product-types";
import { inputClass, textareaClass } from "@/app/components/ui";
import {
  Check,
  Feedback,
  Field,
  HsaShell,
  Input,
  Submit,
  secondary,
} from "../ui";
import {
  importHsaChemicals,
  saveConsumption,
  saveHsaChemical,
} from "../actions";
import { formatDate } from "@/lib/format";
export const dynamic = "force-dynamic";
const resources = {
  WATER: "Água (m³)",
  ELECTRICITY: "Eletricidade (kWh)",
  GASOLINE: "Gasolina (L)",
  DIESEL: "Gasóleo (L)",
  VEHICLE_ELECTRICITY: "Carregamentos elétricos (kWh)",
};
export default async function HsaData({
  searchParams,
}: {
  searchParams?: Promise<{
    produto?: string;
    q?: string;
    error?: string;
    saved?: string;
  }>;
}) {
  await requireHsa();
  const p = await searchParams,
    q = p?.q?.trim() || "",
    db = getPrisma();
  const [chemicals, selected, stock, consumption] = await Promise.all([
    db.hsaChemical.findMany({
      where: q ? { name: { contains: q, mode: "insensitive" } } : {},
      orderBy: { name: "asc" },
      take: 100,
    }),
    p?.produto ? db.hsaChemical.findUnique({ where: { id: p.produto } }) : null,
    db.consumable.findMany({
      where: { productType: { in: chemicalTypes } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 1000,
    }),
    db.hsaConsumption.findMany({
      orderBy: [{ month: "desc" }, { resource: "asc" }],
      take: 72,
    }),
  ]);
  return (
    <HsaShell title="Dados ambientais">
      <Feedback {...p} />
      <section className="space-y-4 border-b border-zinc-800 pb-5">
        <h2 className="text-lg font-semibold">Consumos mensais</h2>
        <form
          action={saveConsumption}
          className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4"
        >
          <Field label="Recurso">
            <select className={inputClass} name="resource">
              {Object.entries(resources).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Input label="Mês" name="month" type="month" required />
          <Input
            label="Quantidade na unidade do recurso"
            name="quantity"
            type="number"
            step="0.000001"
            required
          />
          <Input
            label="Custo sem IVA (€)"
            name="cost"
            type="number"
            step="0.01"
          />
          <Input label="Fatura / fonte" name="invoice" />
          <Input label="Observações / motivo de correção" name="notes" />
          <Submit>Guardar consumo</Submit>
        </form>
        <details>
          <summary className="cursor-pointer py-2">
            Registos de consumo ({consumption.length})
          </summary>
          {consumption.map((c) => (
            <p key={c.id} className="border-t border-zinc-800 py-2 text-sm">
              {c.month} · {resources[c.resource as keyof typeof resources]} ·{" "}
              {c.quantity.toString()} {c.unit} · {c.invoice}
            </p>
          ))}
        </details>
      </section>
      <section className="space-y-3 border-b border-zinc-800 pb-5">
        <h2 className="text-lg font-semibold">Produtos e FDS</h2>
        <details>
          <summary className="cursor-pointer py-2">
            Importar produtos de uma matriz
          </summary>
          <form action={importHsaChemicals} className="grid max-w-xl gap-3">
            <Field label="Matriz XLSX">
              <input type="file" name="file" accept=".xlsx" required />
            </Field>
            <Check
              label="Importar apenas novos produtos como rascunhos; não usar compras como máximos"
              name="confirmImport"
            />
            <Submit>Importar produtos</Submit>
          </form>
        </details>
        <form className="flex flex-wrap gap-3">
          <input
            name="q"
            defaultValue={q}
            className={`${inputClass} max-w-lg`}
            aria-label="Pesquisar produto"
            placeholder="Produto ou designação"
          />
          <button className={secondary}>Pesquisar</button>
          <Link className={secondary} href="/hsa/dados#produto">
            Novo produto
          </Link>
        </form>
        <div className="max-h-80 overflow-y-auto">
          {chemicals.map((c) => (
            <Link
              className="flex items-center justify-between gap-3 border-b border-zinc-800 py-3 text-sm"
              href={`/hsa/dados?produto=${c.id}#produto`}
              key={c.id}
            >
              <span className="min-w-0 break-words">{c.name}</span>
              <span className={c.verified ? "text-teal-200" : "text-amber-300"}>
                {c.verified ? "Validado" : "Por validar"}
              </span>
            </Link>
          ))}
        </div>
      </section>
      <section id="produto" className="space-y-4">
        <h2 className="text-lg font-semibold">
          {selected ? selected.name : "Novo produto HSA"}
        </h2>
        <form
          key={selected?.id || "new"}
          action={saveHsaChemical}
          className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          <input type="hidden" name="id" value={selected?.id || ""} />
          <Input
            label="Designação"
            name="name"
            value={selected?.name}
            required
          />
          <Input
            label="Referência"
            name="reference"
            value={selected?.reference}
          />
          <Field label="Produto do inventário">
            <select
              className={inputClass}
              name="consumableId"
              defaultValue={selected?.consumableId || ""}
            >
              <option value="">Sem ligação (entradas por confirmar)</option>
              {stock.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Input
            label="Data da FDS"
            name="fdsDate"
            type="date"
            value={selected?.fdsDate?.toISOString().slice(0, 10)}
          />
          <Input
            label="FDS (ligação HTTPS)"
            name="fdsUrl"
            type="url"
            value={selected?.fdsUrl}
          />
          <Input
            label="Advertências de perigo (H/EUH)"
            name="hazards"
            value={selected?.hazards}
          />
          <Input
            label="Pictogramas (ex.: GHS02; GHS07)"
            name="pictograms"
            value={selected?.pictograms}
          />
          <Input label="LER recomendado" name="ler" value={selected?.ler} />
          <Input
            label="Densidade (kg/L)"
            name="densityKgL"
            type="number"
            step="0.000001"
            value={selected?.densityKgL?.toString()}
          />
          <Input
            label="Máximo armazenado simultaneamente (kg)"
            name="maximumKg"
            type="number"
            step="0.000001"
            value={selected?.maximumKg?.toString()}
          />
          <Field label="Estado físico">
            <select
              className={inputClass}
              name="physicalState"
              defaultValue={selected?.physicalState || ""}
            >
              <option value="">Por confirmar</option>
              {["Líquido", "Gasoso", "Sólido", "Gás liquefeito"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Input
            label="Tipo de armazenagem"
            name="storage"
            value={selected?.storage}
          />
          <Input
            label="Substância designada (entrada da parte 2)"
            name="designated"
            value={selected?.designated}
          />
          <Input
            label="Categorias Seveso (ex.: H2; P3a; E1)"
            name="categories"
            value={selected?.categories}
          />
          <Check
            label="FDS e classificação revistas pelo HSA (sem categorias se não aplicável)"
            name="verified"
            checked={selected?.verified}
          />
          <Field label="Fundamentação / observações">
            <textarea
              name="notes"
              className={textareaClass}
              defaultValue={selected?.notes}
            />
          </Field>
          <Submit>Guardar produto</Submit>
        </form>
      </section>
      <details>
        <summary className="cursor-pointer py-2 text-sm">
          Últimas alterações HSA
        </summary>
        <AuditList />
      </details>
    </HsaShell>
  );
}
async function AuditList() {
  const rows = await getPrisma().hsaAudit.findMany({
    orderBy: { createdAt: "desc" },
    take: 25,
    select: {
      id: true,
      entity: true,
      action: true,
      createdAt: true,
      actorId: true,
      reason: true,
    },
  });
  return (
    <div>
      {rows.map((r) => (
        <p
          key={r.id}
          className="border-b border-zinc-800 py-2 text-sm text-zinc-400"
        >
          {formatDate(r.createdAt)} · {r.entity} · {r.action} · {r.reason} ·{" "}
          {r.actorId}
        </p>
      ))}
    </div>
  );
}
