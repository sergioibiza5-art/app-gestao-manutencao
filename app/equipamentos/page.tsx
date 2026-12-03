import Link from "next/link";
import {
  ArrowRight,
  ClipboardList,
  FileSpreadsheet,
  Filter,
  GitBranch,
  Plus,
  Ruler,
  Search,
  Settings,
  X,
} from "lucide-react";

import { createEquipment, importEquipmentCsv } from "@/app/actions";
import { AppShell } from "@/app/components/app-shell";
import { DetailsCloseButton } from "@/app/components/details-close-button";
import { DetailsOpenButton } from "@/app/components/details-open-button";
import { ModuleCodificationField } from "@/app/components/module-codification-field";
import {
  buttonClass,
  EmptyState,
  inputClass,
  PageHeader,
  Panel,
  textareaClass,
} from "@/app/components/ui";
import { getModuleData } from "@/lib/data";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

type EquipmentPageProps = {
  searchParams?: Promise<{
    q?: string;
    status?: string;
    location?: string;
    category?: string;
    typeId?: string;
    measurement?: string;
    page?: string;
    erro?: string;
  }>;
};

function normalize(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function FrequencySelect({ name }: { name: string }) {
  return (
    <select name={name} className={inputClass}>
      <option value="MONTHLY">Mensal</option>
      <option value="QUARTERLY">Trimestral</option>
      <option value="FOUR_MONTHLY">Quadrimestral</option>
      <option value="SEMIANNUAL">Semestral</option>
      <option value="ANNUAL">Anual</option>
      <option value="BIENNIAL">Bienal (2 anos)</option>
      <option value="FIVE_YEAR">Quinquenal (5 anos)</option>
      <option value="WEEKLY">Semanal</option>
      <option value="DAILY">Diária</option>
    </select>
  );
}

function InterventionPlanFields({
  prefix,
  title,
  description,
}: {
  prefix: string;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/55 p-3">
      <div className="flex items-start gap-3">
        <input
          id={`${prefix}Enabled`}
          name={`${prefix}Enabled`}
          value="true"
          type="checkbox"
          className="mt-1 size-4 accent-teal-300"
        />

        <div className="min-w-0 flex-1">
          <label htmlFor={`${prefix}Enabled`} className="font-medium text-zinc-100">
            {title}
          </label>
          <p className="mt-1 text-sm leading-5 text-zinc-500">{description}</p>
        </div>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-[0.45fr_1fr]">
        <FrequencySelect name={`${prefix}Frequency`} />
        <textarea name={`${prefix}Actions`} className={textareaClass} placeholder="Ações a realizar" />
      </div>
    </div>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    ACTIVE: "Ativo",
    MAINTENANCE: "Manutenção",
    INACTIVE: "Inativo",
    DISCARDED: "Abatido",
  };

  return labels[status] ?? status;
}

function statusClass(status: string) {
  const classes: Record<string, string> = {
    ACTIVE: "bg-teal-300/10 text-teal-200",
    MAINTENANCE: "bg-amber-300/10 text-amber-200",
    INACTIVE: "bg-zinc-700/40 text-zinc-300",
    DISCARDED: "bg-red-500/10 text-red-200",
  };

  return classes[status] ?? "bg-zinc-800 text-zinc-300";
}

function pageUrl(page: number, params: Record<string, string>) {
  const search = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value && value !== "all") search.set(key, value);
  });

  if (page > 1) search.set("page", String(page));

  const query = search.toString();
  return query ? `/equipamentos?${query}` : "/equipamentos";
}

export default async function EquipmentPage({ searchParams }: EquipmentPageProps) {
  const params = (await searchParams) ?? {};
  const { equipment, equipmentTypes } = await getModuleData();
  type EquipmentItem = (typeof equipment)[number] & {
    isMeasurementMonitoring: boolean;
    regulatoryRequirements?: boolean;
    regulatoryDetails?: string | null;
    equipmentType?: { name: string } | null;
    parentEquipment?: { id: string; name: string; code: string | null; status: string } | null;
    childEquipment?: Array<{
      id: string;
      name: string;
      code: string | null;
      status: string;
      category: string;
      location: string | null;
      isMeasurementMonitoring: boolean;
    }>;
  };

  const typedEquipment = equipment as EquipmentItem[];
  const q = normalize(params.q);
  const status = params.status || "all";
  const location = params.location || "all";
  const category = params.category || "all";
  const typeId = params.typeId || "all";
  const measurement = params.measurement || "all";
  const currentPage = Math.max(Number(params.page || 1), 1);
  const pageSize = 25;
  const templateHref =
    "data:text/csv;charset=utf-8," +
    encodeURIComponent("nome;codigo_interno;data_aquisicao;fornecedor;localizacao;departamento;marca;modelo;numero_serie;medicao_monitorizacao;requisitos_regulamentares;quais_requisitos;categoria\nCompressor 1;COMP-01;2026-01-10;Fornecedor;Sala tecnica;Manutencao;Marca;Modelo;SN001;nao;sim;Diretiva maquinas;Infraestrutura\n");

 const locations = Array.from(
  new Set(typedEquipment.map((item) => item.location).filter(Boolean) as string[])
).sort((a, b) => a.localeCompare(b, "pt"));

const categories = Array.from(
  new Set(typedEquipment.map((item) => item.category).filter(Boolean) as string[])
).sort((a, b) => a.localeCompare(b, "pt"));

const filteredEquipment = typedEquipment.filter((item) => {
    const haystack = [
      item.name,
      item.code,
      item.category,
      item.brand,
      item.model,
      item.serialNumber,
      item.supplier,
      item.location,
      item.responsibleDepartment,
      item.status,
      item.equipmentType?.name,
      item.parentEquipment?.name,
      item.parentEquipment?.code,
      ...(item.childEquipment ?? []).flatMap((child) => [child.name, child.code, child.category, child.location]),
      item.notes,
    ]
      .map(normalize)
      .join(" ");

    return (
      (!q || haystack.includes(q)) &&
      (status === "all" || item.status === status) &&
      (location === "all" || item.location === location) &&
      (category === "all" || item.category === category) &&
      (typeId === "all" || item.equipmentTypeId === typeId) &&
      (measurement === "all" ||
      (measurement === "true" && item.isMeasurementMonitoring) ||
      (measurement === "false" && !item.isMeasurementMonitoring))
    );
  });

  const totalPages = Math.max(Math.ceil(filteredEquipment.length / pageSize), 1);
  const safePage = Math.min(currentPage, totalPages);
  const paginatedEquipment = filteredEquipment.slice((safePage - 1) * pageSize, safePage * pageSize);

  const activeCount = typedEquipment.filter((item) => item.status === "ACTIVE").length;
  const maintenanceCount = typedEquipment.filter((item) => item.status === "MAINTENANCE").length;
  const inactiveCount = typedEquipment.filter((item) => item.status === "INACTIVE").length;
  const measurementCount = typedEquipment.filter((item) => item.isMeasurementMonitoring).length;

  const filterParams = {
    q: params.q || "",
    status,
    location,
    category,
    typeId,
    measurement,
  };
  const filterKey = JSON.stringify(filterParams);
  const hasFilters = Boolean(q) || [status, location, category, typeId, measurement].some((value) => value !== "all");
  const equipmentReturnParams = new URLSearchParams();
  Object.entries({ ...filterParams, page: params.page || "" }).forEach(([key, value]) => {
    if (value && value !== "all") equipmentReturnParams.set(key, value);
  });
  const equipmentReturnPath = equipmentReturnParams.toString()
    ? `/equipamentos?${equipmentReturnParams}`
    : "/equipamentos";

  return (
    <AppShell activeHref="/equipamentos">
      <PageHeader
        eyebrow="Cadastro"
        title="Equipamentos"
        description="Gestão rápida de equipamentos com pesquisa, filtros e tabela compacta para grandes volumes."
        action={
          <DetailsOpenButton targetId="novo-equipamento" className={buttonClass}>
            <Plus size={18} />
            Novo equipamento
          </DetailsOpenButton>
        }
      />

      {params.erro && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm font-semibold text-rose-100">
          {params.erro}
        </div>
      )}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Panel>
          <p className="text-sm text-zinc-500">Total</p>
          <p className="mt-2 text-3xl font-semibold text-zinc-50">{equipment.length}</p>
        </Panel>

        <Panel>
          <p className="text-sm text-zinc-500">Ativos</p>
          <p className="mt-2 text-3xl font-semibold text-teal-200">{activeCount}</p>
        </Panel>

        <Panel>
          <p className="text-sm text-zinc-500">Em manutenção</p>
          <p className="mt-2 text-3xl font-semibold text-amber-200">{maintenanceCount}</p>
        </Panel>

        <Panel>
          <p className="text-sm text-zinc-500">Inativos</p>
          <p className="mt-2 text-3xl font-semibold text-rose-200">{inactiveCount}</p>
        </Panel>

        <Panel>
          <p className="text-sm text-zinc-500">Medição / monitorização</p>
          <p className="mt-2 text-3xl font-semibold text-lime-200">{measurementCount}</p>
        </Panel>
      </section>

      <section className="space-y-4">
        <Panel>
            <div className="flex items-center gap-3">
              <Filter size={21} className="text-teal-300" />
              <h2 className="text-xl font-semibold text-zinc-50">Filtros</h2>
            </div>

            <form key={filterKey} action="/equipamentos" className="mt-4 grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-6">
              <div className="relative md:col-span-2 xl:col-span-2">
                <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                <input
                  name="q"
                  defaultValue={params.q ?? ""}
                  className={`${inputClass} min-w-0 pl-9 text-sm`}
                  placeholder="Pesquisar por código, nome, modelo..."
                />
              </div>

              <select name="status" defaultValue={status} className={`${inputClass} min-w-0 text-sm`}>
                <option value="all">Todos os estados</option>
                <option value="ACTIVE">Ativo</option>
                <option value="MAINTENANCE">Em manutenção</option>
                <option value="INACTIVE">Inativo</option>
                <option value="DISCARDED">Abatido</option>
              </select>

              <select name="location" defaultValue={location} className={`${inputClass} min-w-0 text-sm`}>
                <option value="all">Todas as localizações</option>
                {locations.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>

              <select name="category" defaultValue={category} className={`${inputClass} min-w-0 text-sm`}>
                <option value="all">Todas as categorias</option>
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>

              <select name="typeId" defaultValue={typeId} className={`${inputClass} min-w-0 text-sm`}>
                <option value="all">Todos os tipos/checklists</option>
                {equipmentTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>

              <select name="measurement" defaultValue={measurement} className={`${inputClass} min-w-0 text-sm`}>
                <option value="all">Todos</option>
                <option value="true">Só medição/monitorização</option>
                <option value="false">Sem medição/monitorização</option>
              </select>

              <div className="grid grid-cols-2 gap-3 md:col-span-2 xl:col-span-2">
                <button className={`${buttonClass} w-full whitespace-nowrap text-sm`}>Aplicar</button>

                <Link
                  href="/equipamentos"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-4 text-sm font-semibold text-zinc-100 transition hover:border-teal-300/50"
                >
                  <X size={16} />
                  Limpar
                </Link>
              </div>
            </form>
            {hasFilters && <div className="mt-3 flex flex-wrap gap-2 text-xs text-teal-200" aria-label="Filtros aplicados">
              {q && <span>Pesquisa: {params.q}</span>}
              {status !== "all" && <span>Estado: {statusLabel(status)}</span>}
              {location !== "all" && <span>Local: {location}</span>}
              {category !== "all" && <span>Categoria: {category}</span>}
              {typeId !== "all" && <span>Tipo: {equipmentTypes.find((type) => type.id === typeId)?.name ?? typeId}</span>}
              {measurement !== "all" && <span>{measurement === "true" ? "Só medição/monitorização" : "Sem medição/monitorização"}</span>}
            </div>}
          </Panel>

          <details id="novo-equipamento" className="group">
            <summary className="hidden">
              <Plus size={18} />
              Novo equipamento
            </summary>

            <div className="fixed inset-0 z-100 hidden overflow-y-auto bg-black/80 p-3 backdrop-blur-sm group-open:block sm:p-6">
              <div className="mx-auto flex min-h-full w-full max-w-6xl items-start justify-center py-4">
                <div className="max-h-[calc(100vh-7rem)] w-full overflow-y-auto rounded-xl">
                <Panel>
            <div className="flex items-center gap-3">
              <Settings size={22} className="text-orange-300" />
              <h2 className="text-xl font-semibold text-zinc-50">Novo equipamento</h2>
              <DetailsCloseButton targetId="novo-equipamento" />
            </div>

            <form action={createEquipment} className="mt-4 space-y-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                <input name="name" required className={inputClass} placeholder="Nome do equipamento" />
                <input name="code" className={inputClass} placeholder="Código interno" />
                <input name="purchaseDate" type="date" className={inputClass} />
                <input name="supplier" className={inputClass} placeholder="Fornecedor" />
                <input name="location" className={inputClass} placeholder="Localização" />
                <input name="responsibleDepartment" className={inputClass} placeholder="Dep. responsável" />
                <input name="brand" className={inputClass} placeholder="Fabricante / Marca" />
                <input name="model" className={inputClass} placeholder="Modelo" />
                <input name="serialNumber" className={inputClass} placeholder="N.º de série" />

                <select name="equipmentTypeId" className={inputClass}>
                  <option value="">Sem tipo/checklist associado</option>
                  {equipmentTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>

                <select name="parentEquipmentId" className={inputClass}>
                  <option value="">Sem equipamento-pai</option>
                  {equipment.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}{item.code ? ` - ${item.code}` : ""}
                    </option>
                  ))}
                </select>

                <select name="isMeasurementMonitoring" className={inputClass}>
  <option value="false">Não é equipamento de medição/monitorização</option>
  <option value="true">É equipamento de medição/monitorização</option>
</select>

                <label className="space-y-2 xl:col-span-1">
                  <span className="text-sm font-medium text-zinc-300">DL50 aplicável?</span>
                  <select name="requiresDl50" className={inputClass} defaultValue="false">
                    <option value="false">Não</option>
                    <option value="true">Sim</option>
                  </select>
                </label>

                <label className="space-y-2 xl:col-span-1">
                  <span className="text-sm font-medium text-zinc-300">Requisitos regulamentares?</span>
                  <select name="regulatoryRequirements" className={inputClass}>
                    <option value="false">Não</option>
                    <option value="true">Sim</option>
                  </select>
                </label>

                <label className="space-y-2 md:col-span-2">
                  <span className="text-sm font-medium text-zinc-300">Se sim, quais?</span>
                  <textarea
                    name="regulatoryDetails"
                    className={textareaClass}
                    placeholder="Ex.: diretiva, regulamento, requisito legal ou norma aplicável"
                  />
                </label>

<input
  name="category"
  className={inputClass}
  placeholder="Categoria"
/>

                <select name="status" className={inputClass}>
                  <option value="ACTIVE">Ativo</option>
                  <option value="MAINTENANCE">Em manutenção</option>
                  <option value="INACTIVE">Inativo</option>
                  <option value="DISCARDED">Abatido</option>
                </select>
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2">
                  <ClipboardList size={19} className="text-teal-300" />
                  <h3 className="font-semibold text-zinc-100">Intervenções previstas</h3>
                </div>

                <div className="grid gap-3 lg:grid-cols-2">
                  <InterventionPlanFields
                    prefix="inspectionInternal"
                    title="Inspeção interna"
                    description="Verificação feita pela equipa interna."
                  />
                  <InterventionPlanFields
                    prefix="inspectionExternal"
                    title="Inspeção externa"
                    description="Verificação feita por entidade ou fornecedor externo."
                  />
                  <InterventionPlanFields
                    prefix="maintenanceInternal"
                    title="Manutenção interna"
                    description="Manutenção executada pela equipa interna."
                  />
                  <InterventionPlanFields
                    prefix="maintenanceExternal"
                    title="Manutenção externa"
                    description="Manutenção executada por fornecedor externo."
                  />
                </div>
              </div>

              <textarea name="notes" className={`${textareaClass} min-h-24`} placeholder="Notas gerais do equipamento" />
              <button className={buttonClass}>Guardar equipamento</button>
            </form>
            <div className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
              <div className="flex items-center gap-3">
                <FileSpreadsheet size={20} className="text-lime-300" />
                <h3 className="font-semibold text-zinc-100">Importar por Excel/CSV</h3>
              </div>
              <a href={templateHref} download="modelo_equipamentos.csv" className="mt-3 inline-flex text-sm font-semibold text-lime-200">
                Descarregar modelo
              </a>
              <form action={importEquipmentCsv} encType="multipart/form-data" className="mt-3 grid gap-3">
                <input name="file" type="file" accept=".csv,text/csv" className={inputClass} />
                <button className={buttonClass}>Importar equipamentos</button>
              </form>
            </div>
          </Panel>
          </div>
        </div>
      </div>
          </details>

        <Panel className="min-w-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold text-zinc-50">Equipamentos</h2>
              <p className="mt-1 text-sm text-zinc-500">
                {filteredEquipment.length} de {typedEquipment.length} equipamentos · página {safePage} de {totalPages}
              </p>
            </div>
            <ModuleCodificationField moduleKey="equipamentos" returnPath={equipmentReturnPath} />
          </div>
          <div className="mt-4 overflow-hidden rounded-xl border border-zinc-800">
            {paginatedEquipment.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title="Sem equipamentos encontrados"
                  description="Não existem equipamentos com os filtros selecionados."
                />
              </div>
            ) : (
              <>
                <div className="hidden grid-cols-[120px_minmax(220px,1fr)_150px_130px_130px_110px] border-b border-zinc-800 bg-zinc-900/60 px-4 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500 xl:grid">
                  <div>Código</div>
                  <div>Equipamento</div>
                  <div>Local</div>
                  <div>Categoria</div>
                  <div>Estado</div>
                  <div></div>
                </div>

                <div className="divide-y divide-zinc-800">
                  {paginatedEquipment.map((item) => (
                    <Link
                      key={item.id}
                      href={`/equipamentos/${item.id}`}
                      className="block p-4 transition hover:bg-zinc-900/70 xl:grid xl:grid-cols-[120px_minmax(220px,1fr)_150px_130px_130px_110px] xl:items-center"
                    >
                      <div>
                        <p className="font-semibold text-zinc-100">{item.code ?? "—"}</p>
                        <p className="mt-1 text-xs text-zinc-600 xl:hidden">
                          Aquisição: {formatDate(item.purchaseDate)}
                        </p>
                      </div>

                      <div className="mt-3 min-w-0 xl:mt-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-semibold text-zinc-50">{item.name}</p>
                          {item.isMeasurementMonitoring && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-lime-300/10 px-2 py-1 text-xs text-lime-200">
                              <Ruler size={13} />
                              medição
                            </span>
                          )}
                        </div>
                        <p className="mt-1 truncate text-sm text-zinc-500">
                          {item.equipmentType?.name ?? "sem tipo"} - {item.model ?? "sem modelo"}
                        </p>
                        {item.parentEquipment ? (
                          <p className="mt-2 inline-flex max-w-full items-center gap-1 rounded-md border border-cyan-300/25 bg-cyan-300/10 px-2 py-1 text-xs font-semibold text-cyan-100">
                            <GitBranch size={13} />
                            <span className="truncate">Faz parte de {item.parentEquipment.name}</span>
                          </p>
                        ) : null}
                        {(item.childEquipment?.length ?? 0) > 0 ? (
                          <p className="mt-2 inline-flex max-w-full items-center gap-1 rounded-md border border-orange-300/25 bg-orange-300/10 px-2 py-1 text-xs font-semibold text-orange-100">
                            <GitBranch size={13} />
                            <span className="truncate">
                              {item.childEquipment!.length} associado{item.childEquipment!.length === 1 ? "" : "s"}:{" "}
                              {item.childEquipment!.slice(0, 2).map((child) => child.name).join(", ")}
                              {item.childEquipment!.length > 2 ? "..." : ""}
                            </span>
                          </p>
                        ) : null}
                      </div>

                      <div className="mt-3 text-sm text-zinc-400 xl:mt-0">
                        {item.location ?? "Sem local"}
                      </div>

                      <div className="mt-3 text-sm text-zinc-400 xl:mt-0">
                        {item.category ?? "Sem categoria"}
                      </div>

                      <div className="mt-3 xl:mt-0">
                        <span className={`rounded-md px-2 py-1 text-xs font-medium ${statusClass(item.status)}`}>
                          {statusLabel(item.status)}
                        </span>
                      </div>

                      <div className="mt-3 flex items-center gap-2 text-sm font-medium text-teal-300 xl:mt-0 xl:justify-end">
                        Abrir ficha
                        <ArrowRight size={16} />
                      </div>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </div>

          {totalPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <Link
                href={pageUrl(Math.max(safePage - 1, 1), filterParams)}
                className={`inline-flex h-10 items-center justify-center rounded-lg border border-zinc-800 px-4 text-sm font-semibold ${
                  safePage === 1
                    ? "pointer-events-none opacity-40"
                    : "bg-zinc-950 text-zinc-100 hover:border-teal-300/50"
                }`}
              >
                Anterior
              </Link>

              <p className="text-sm text-zinc-500">
                {safePage} / {totalPages}
              </p>

              <Link
                href={pageUrl(Math.min(safePage + 1, totalPages), filterParams)}
                className={`inline-flex h-10 items-center justify-center rounded-lg border border-zinc-800 px-4 text-sm font-semibold ${
                  safePage === totalPages
                    ? "pointer-events-none opacity-40"
                    : "bg-zinc-950 text-zinc-100 hover:border-teal-300/50"
                }`}
              >
                Seguinte
              </Link>
            </div>
          )}
        </Panel>
      </section>
    </AppShell>
  );
}
