import { requireUser } from "@/lib/auth";
import { canHsa } from "@/lib/hsa-auth";
import { dailyPath } from "@/lib/daily-maintenance";
import { isCleaning, maintenancePlan } from "@/lib/mcc-maintenance-plan";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ClipboardCheck,
  ExternalLink,
  FileText,
  GitBranch,
  History,
  Package,
  Receipt,
  Ruler,
  ShieldCheck,
} from "lucide-react";

import {
  saveEquipmentDl50Summary,
  updateEquipmentBasics,
  updateEquipmentMaintenanceInterval,
} from "@/app/actions";
import { AppShell } from "@/app/components/app-shell";
import { DetailsOpenButton } from "@/app/components/details-open-button";
import { DetailsPopup } from "@/app/components/details-modal";
import {
  buttonClass,
  EmptyState,
  inputClass,
  PageHeader,
  Panel,
  textareaClass,
} from "@/app/components/ui";
import { getEquipmentDetail, getEquipmentOptions, getEquipmentTypes } from "@/lib/data";
import { canConfigureProductionEquipment } from "@/lib/production";
import { productionEquipmentRevision } from "@/lib/production-equipment";
import { ProductionEquipmentSelector } from "@/app/producao/equipamentos/selector";
import { formatCurrency, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";

type EquipmentDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ erro?: string }>;
};

function kindLabel(kind: string) {
  return kind === "INSPECTION" ? "Inspeção" : "Manutenção";
}

function typeLabel(type: string) {
  return type === "EXTERNAL" ? "Externa" : "Interna";
}

function frequencyLabel(frequency: string) {
  const labels: Record<string, string> = {
    DAILY: "Diária",
    WEEKLY: "Semanal",
    MONTHLY: "Mensal",
    EVERY_TWO_MONTHS: "Bimestral",
    QUARTERLY: "Trimestral",
    FOUR_MONTHLY: "Quadrimestral",
    SEMIANNUAL: "Semestral",
    ANNUAL: "Anual",
    BIENNIAL: "Bienal (2 anos)",
    FIVE_YEAR: "Quinquenal (5 anos)",
  };

  return labels[frequency] ?? frequency;
}

function scheduleStatusLabel(status: string) {
  const labels: Record<string, string> = {
    SCHEDULED: "Agendada",
    DONE: "Concluída",
    CANCELED: "Cancelada",
  };

  return labels[status] ?? status;
}

function workOrderStatusLabel(status: string) {
  const labels: Record<string, string> = {
    OPEN: "Aberta",
    IN_PROGRESS: "Em curso",
    PAUSED: "Pausada",
    SUSPENDED: "Suspensa",
    DONE: "Concluída",
    VALIDATED: "Validada",
    CANCELED: "Cancelada",
  };

  return labels[status] ?? status;
}

function workOrderStatusClass(status: string) {
  if (status === "VALIDATED") return "border-emerald-300/35 bg-emerald-300/10 text-emerald-200";
  if (status === "DONE") return "border-teal-300/35 bg-teal-300/10 text-teal-200";
  if (status === "IN_PROGRESS") return "border-blue-300/35 bg-blue-300/10 text-blue-200";
  if (status === "PAUSED" || status === "SUSPENDED") return "border-amber-300/35 bg-amber-300/10 text-amber-200";
  if (status === "CANCELED") return "border-rose-300/35 bg-rose-300/10 text-rose-200";
  return "border-zinc-700 bg-zinc-900 text-zinc-300";
}

function durationLabel(seconds?: number | null) {
  const safeSeconds = Math.max(Number(seconds ?? 0), 0);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);

  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function dateInputValue(date: Date | null) {
  return date ? date.toISOString().slice(0, 10) : "";
}

const dl50Questions = [
  ["ceMark", "Marcação CE"],
  ["manufacturerManual", "Manual do fabricante disponível"],
  ["suitableForUse", "Equipamento adequado à utilização prevista"],
  ["maintenancePlan", "Plano de manutenção preventiva existente"],
  ["safetyDependsOnInstallation", "Segurança depende da instalação"],
  ["subjectToRiskDeterioration", "Equipamento sujeito a deteriorações que possam causar riscos"],
  ["needsPeriodicVerification", "Necessita de verificações periódicas específicas"],
  ["hasDangerZone", "Possui zonas perigosas acessíveis"],
  ["hasMovingPartsRisk", "Possui elementos móveis com risco mecânico"],
  ["hasIdentifiedControls", "Possui comandos identificados"],
  ["voluntaryStart", "Arranque apenas por ação voluntária"],
  ["emergencyStopRequired", "Paragem de emergência necessária"],
  ["projectionRisk", "Risco de projeções"],
  ["emissionRisk", "Risco de emanações, poeiras, vapores ou líquidos"],
  ["electricalRisk", "Risco elétrico"],
  ["fireRisk", "Risco de incêndio"],
  ["explosionRisk", "Risco de explosão"],
  ["energyIsolation", "Fontes de energia isoláveis"],
  ["safetySignage", "Sinalização de segurança aplicável"],
  ["operatorsInformed", "Operadores informados/formados"],
  ["usedAccordingToManufacturer", "Utilização conforme instruções do fabricante"],
] as const;

const dl50QuestionSections = [
  {
    title: "1. Documentacao e enquadramento",
    description: "Evidencias de conformidade, informacao do fabricante e avaliacao de riscos.",
    items: [
      ["ceMark", "Marcacao CE"],
      ["manufacturerManual", "Manual do fabricante disponivel"],
      ["conformityDeclaration", "Declaracao de conformidade disponivel"],
      ["riskAssessment", "Avaliacao de riscos documentada"],
      ["suitableForUse", "Equipamento adequado a utilizacao prevista"],
      ["usedAccordingToManufacturer", "Utilizacao conforme instrucoes do fabricante"],
    ],
  },
  {
    title: "2. Utilizacao, instalacao e verificacoes",
    description: "Plano preventivo, registos, verificacoes especificas e condicoes de instalacao.",
    items: [
      ["maintenancePlan", "Plano de manutencao preventiva existente"],
      ["maintenanceRecords", "Registos de manutencao/verificacao mantidos"],
      ["instructionsAvailableAtWorkplace", "Instrucoes disponiveis no local de trabalho"],
      ["safetyDependsOnInstallation", "Seguranca depende da instalacao"],
      ["installationVerification", "Instalacao verificada antes da utilizacao"],
      ["inspectionAfterAssembly", "Verificacao apos montagem ou reinstalacao"],
      ["subjectToRiskDeterioration", "Sujeito a deterioracoes que possam causar riscos"],
      ["needsPeriodicVerification", "Necessita de verificacoes periodicas especificas"],
      ["periodicInspectionPlan", "Plano de verificacoes periodicas definido"],
      ["inspectionAfterExceptionalEvents", "Verificacao apos eventos excecionais"],
    ],
  },
  {
    title: "3. Estrutura, acesso e posto de trabalho",
    description: "Condicoes fisicas, estabilidade, acessos, iluminacao e ergonomia.",
    items: [
      ["stableAndResistant", "Equipamento estavel e resistente"],
      ["safeAccess", "Acessos e zonas de trabalho seguros"],
      ["adequateLighting", "Iluminacao adequada para utilizacao/manutencao"],
      ["ergonomicConditions", "Condicoes ergonomicas adequadas"],
    ],
  },
  {
    title: "4. Protecoes e riscos mecanicos",
    description: "Zonas perigosas, partes moveis, protecoes e risco de projecoes.",
    items: [
      ["hasDangerZone", "Possui zonas perigosas acessiveis"],
      ["hasMovingPartsRisk", "Possui elementos moveis com risco mecanico"],
      ["guardsAndProtectiveDevices", "Resguardos/protecao adequados e funcionais"],
      ["projectionRisk", "Risco de projecoes"],
    ],
  },
  {
    title: "5. Comandos, paragem e energia",
    description: "Comandos identificados, arranque voluntario, paragem segura e isolamento de energia.",
    items: [
      ["hasIdentifiedControls", "Possui comandos identificados"],
      ["controlSystemSafe", "Sistema de comando seguro e coerente"],
      ["voluntaryStart", "Arranque apenas por acao voluntaria"],
      ["safeStop", "Paragem segura"],
      ["emergencyStopRequired", "Paragem de emergencia necessaria"],
      ["emergencyStopAccessible", "Paragem de emergencia acessivel e funcional"],
      ["energyFailureSafe", "Falha/restabelecimento de energia nao cria perigo"],
      ["energyIsolation", "Fontes de energia isolaveis"],
      ["residualEnergyControlled", "Energia residual controlada/descargavel"],
    ],
  },
  {
    title: "6. Riscos especificos",
    description: "Riscos eletricos, incendio, explosao, emissoes, superficies e vibracoes.",
    items: [
      ["emissionRisk", "Risco de emanacoes, poeiras, vapores ou liquidos"],
      ["electricalRisk", "Risco eletrico"],
      ["fireRisk", "Risco de incendio"],
      ["explosionRisk", "Risco de explosao"],
      ["hotColdSurfaceRisk", "Risco por superficies quentes ou frias"],
      ["noiseVibrationControlled", "Ruido/vibracao avaliados e controlados"],
    ],
  },
  {
    title: "7. Sinalizacao, informacao e EPI",
    description: "Sinalizacao, avisos, formacao dos operadores e equipamentos de protecao.",
    items: [
      ["safetySignage", "Sinalizacao de seguranca aplicavel"],
      ["signageAndLabelsLegible", "Sinalizacao/rotulagem legivel"],
      ["warningDevices", "Dispositivos de aviso adequados"],
      ["operatorsInformed", "Operadores informados/formados"],
      ["ppeDefined", "EPI necessario definido e comunicado"],
    ],
  },
] as const;

const dl50Articles = [
  ["article1Notes", "Artigo 1.º - Objeto e ambito"],
  ["article2Notes", "Artigo 2.º - Definicoes"],
  ["article3Notes", "Artigo 3.º"],
  ["article4Notes", "Artigo 4.º"],
  ["article5Notes", "Artigo 5.º - Riscos especificos"],
  ["article6Notes", "Artigo 6.º"],
  ["article7Notes", "Artigo 7.º"],
  ["article8Notes", "Artigo 8.º"],
  ["article9Notes", "Artigo 9.º"],
  ["article10Notes", "Artigo 10.º"],
  ["article11Notes", "Artigo 11.º"],
  ["article12Notes", "Artigo 12.º"],
  ["article13Notes", "Artigo 13.º"],
  ["article14Notes", "Artigo 14.º"],
  ["article15Notes", "Artigo 15.º"],
  ["article16Notes", "Artigo 16.º"],
  ["article17Notes", "Artigo 17.º"],
  ["article18Notes", "Artigo 18.º"],
  ["article19Notes", "Artigo 19.º"],
  ["article20Notes", "Artigo 20.º"],
  ["article21Notes", "Artigo 21.º"],
  ["article22Notes", "Artigo 22.º"],
  ["article23Notes", "Artigo 23.º - Equipamentos moveis / capotamento"],
  ["article24Notes", "Artigo 24.º - Transmissao de energia"],
  ["article25Notes", "Artigo 25.º - Risco de contacto e arrastamento"],
  ["article26Notes", "Artigo 26.º - Equipamentos moveis automotores"],
  ["article27Notes", "Artigo 27.º - Elevacao de cargas / instalacao"],
  ["article28Notes", "Artigo 28.º - Elevacao de cargas / sinalizacao"],
  ["article29Notes", "Artigo 29.º - Elevacao ou transporte de trabalhadores"],
  ["article30Notes", "Artigo 30.º"],
  ["article31Notes", "Artigo 31.º"],
  ["article32Notes", "Artigo 32.º - Utilizacao de equipamentos moveis"],
  ["article33Notes", "Artigo 33.º - Equipamentos de elevacao de cargas"],
  ["article34Notes", "Artigo 34.º - Elevacao de cargas nao guiadas"],
  ["article35Notes", "Artigo 35.º - Organizacao da elevacao de cargas"],
  ["article36Notes", "Artigo 36.º - Trabalhos temporarios em altura"],
  ["article37Notes", "Artigo 37.º - Protecao coletiva em altura"],
  ["article38Notes", "Artigo 38.º - Utilizacao de escadas"],
  ["article39Notes", "Artigo 39.º - Tecnicas de acesso por cordas"],
  ["article40Notes", "Artigo 40.º - Utilizacao de andaime"],
  ["article41Notes", "Artigo 41.º - Estabilidade do andaime"],
  ["article42Notes", "Artigo 42.º - Plataformas do andaime"],
  ["article43Notes", "Artigo 43.º - Contraordenacoes"],
  ["article44Notes", "Artigo 44.º - Trabalhos em altura / prazo"],
  ["article45Notes", "Artigo 45.º - Revogacao"],
] as const;

const documentTypeLabels: Record<string, string> = {
  INVOICE: "Fatura",
  WARRANTY: "Garantia",
  MANUAL: "Manual",
  CERTIFICATE: "Certificado",
  CONTRACT: "Contrato",
  DL50_ASSESSMENT: "Avaliação DL 50/2005",
  OTHER: "Outro",
};

function Dl50AnswerSelect({
  name,
  defaultValue,
}: {
  name: string;
  defaultValue?: string | null;
}) {
  return (
    <select name={name} className={inputClass} defaultValue={defaultValue ?? ""}>
      <option value="">Por avaliar</option>
      <option value="YES">Sim</option>
      <option value="NO">Não</option>
      <option value="NA">Não aplicável</option>
    </select>
  );
}

function Dl50Fields({ source }: { source?: Record<string, unknown> | null }) {
  return (
    <>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {dl50Questions.map(([name, label]) => (
          <label key={name} className="rounded-lg border border-zinc-800 bg-zinc-950/55 p-3">
            <span className="block min-h-10 text-sm font-medium leading-5 text-zinc-200">{label}</span>
            <span className="mt-3 block">
              <Dl50AnswerSelect name={name} defaultValue={typeof source?.[name] === "string" ? String(source?.[name]) : null} />
            </span>
          </label>
        ))}
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {dl50Articles.map(([name, label]) => (
          <label key={name} className="space-y-2">
            <span className="text-sm font-medium text-zinc-300">{label}</span>
            <textarea
              name={name}
              className="min-h-20 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-teal-300/60"
              defaultValue={typeof source?.[name] === "string" ? String(source?.[name]) : ""}
              placeholder={`Observações do ${label}`}
            />
          </label>
        ))}
      </div>
    </>
  );
}

void Dl50Fields;

function Dl50FieldsSectioned({ source }: { source?: Record<string, unknown> | null }) {
  return (
    <>
      <div className="space-y-4">
        {dl50QuestionSections.map((section) => (
          <section key={section.title} className="rounded-lg border border-zinc-800 bg-zinc-950/45 p-4">
            <div className="mb-3">
              <h4 className="text-sm font-semibold uppercase tracking-[0.12em] text-teal-200">{section.title}</h4>
              <p className="mt-1 text-xs leading-5 text-zinc-500">{section.description}</p>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {section.items.map(([name, label]) => (
                <label key={name} className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3">
                  <span className="block min-h-10 text-sm font-medium leading-5 text-zinc-200">{label}</span>
                  <span className="mt-3 block">
                    <Dl50AnswerSelect name={name} defaultValue={typeof source?.[name] === "string" ? String(source?.[name]) : null} />
                  </span>
                </label>
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-5 rounded-lg border border-zinc-800 bg-zinc-950/45 p-4">
        <h4 className="text-sm font-semibold uppercase tracking-[0.12em] text-teal-200">Observacoes por artigo</h4>
        <p className="mt-1 text-xs leading-5 text-zinc-500">Regista evidencias, exclusoes, medidas ou justificacoes por artigo aplicavel do DL 50/2005.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {dl50Articles.map(([name, label]) => (
            <label key={name} className="space-y-2">
              <span className="text-sm font-medium text-zinc-300">{label}</span>
              <textarea
                name={name}
                className="min-h-20 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-3 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-teal-300/60"
                defaultValue={typeof source?.[name] === "string" ? String(source?.[name]) : ""}
                placeholder={`Observacoes do ${label}`}
              />
            </label>
          ))}
        </div>
      </div>
    </>
  );
}

function dl50StatusLabel(status?: string | null) {
  if (status === "CONFORM") return "Conforme";
  if (status === "NEEDS_ACTION") return "Não conforme";
  if (status === "ARCHIVED") return "DL50 Arquivado";
  if (status === "DRAFT") return "A avaliar";
  return "A avaliar";
}

function dl50StatusClass(status?: string | null) {
  if (status === "CONFORM") return "border-emerald-300/40 bg-emerald-300/10 text-emerald-200";
  if (status === "NEEDS_ACTION") return "border-amber-300/40 bg-amber-300/10 text-amber-200";
  if (status === "ARCHIVED") return "border-zinc-700 bg-zinc-900 text-zinc-400";
  return "border-sky-300/40 bg-sky-300/10 text-sky-200";
}

function equipmentCodePrefix(code?: string | null) {
  const normalized = (code ?? "").trim().toUpperCase();
  if (!normalized) return "";
  const match = normalized.match(/^(.+?)[\s_-]*\d+$/);
  return match?.[1] ? match[1] : normalized;
}

export default async function EquipmentDetailPage({ params, searchParams }: EquipmentDetailPageProps) {
  const { id } = await params;
  const query = (await searchParams) ?? {};
  const [equipment, equipmentTypes, equipmentOptions] = await Promise.all([
    getEquipmentDetail(id),
    getEquipmentTypes(),
    getEquipmentOptions(),
  ]);

  if (!equipment) {
    notFound();
  }

  const activeTemplate = equipment.equipmentType?.checklistTemplates[0];
  const equipmentExpenseTotal = equipment.expenses.reduce(
    (sum, expense) => sum + Number(expense.amount ?? 0),
    0
  );

const ticketCostTotal = equipment.tickets.reduce(
  (sum, ticket) => sum + Number(ticket.totalCost ?? 0),
  0
);

const maintenanceCostTotal = Number(equipment.maintenanceCostTotal ?? 0);

const openTicketsCount = equipment.tickets.filter((ticket) =>
  ["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED", "DONE"].includes(ticket.status)
).length;

const activeWorkOrdersCount = equipment.workOrders.filter((workOrder) =>
  ["IN_PROGRESS", "PAUSED", "SUSPENDED"].includes(workOrder.status)
).length;
const latestDl50Assessment = equipment.dl50Assessments.find((assessment) => assessment.status !== "ARCHIVED");
const latestDl50Document =
  latestDl50Assessment?.document ??
  equipment.documents.find((document) => document.type === "DL50_ASSESSMENT" && document.fileUrl);
  const isEquipmentOperational = !["INACTIVE", "DISCARDED"].includes(equipment.status);
  const hasEquipmentFamily = Boolean(equipment.parentEquipment) || equipment.childEquipment.length > 0;

  const programmedSchedules = isEquipmentOperational ? equipment.maintenanceSchedules.filter(
    (schedule) => schedule.status === "SCHEDULED" && !["DONE", "VALIDATED", "CANCELED"].includes(schedule.workOrder?.status ?? ""),
  ) : [];
  const intervalEditorUser = await requireUser();
  const productionOption = { id: equipment.id, name: equipment.name, code: equipment.code, status: equipment.status, productionEnabled: equipment.productionEnabled };
  const canEditIntervals = ["ADMIN", "MANAGER"].includes(intervalEditorUser.role);
  const visibleMaintenanceSchedules = isEquipmentOperational ? equipment.maintenanceSchedules : [];
  const completedWorkOrders = equipment.workOrders
    .filter((workOrder) => ["DONE", "VALIDATED"].includes(workOrder.status))
    .sort(
      (a, b) =>
        (b.validatedAt ?? b.closedAt ?? b.openedAt).getTime() -
        (a.validatedAt ?? a.closedAt ?? a.openedAt).getTime(),
    );

  const historyItems = [
    ...equipment.interventionLogs.map((item) => ({
      id: item.id,
      date: item.performedAt,
      title: item.title,
      type: `${kindLabel(item.kind)} ${typeLabel(item.type).toLowerCase()}`,
      by: item.performedBy ?? "Sem responsável",
      description: item.actionsDone,
      result: item.result,
      cost: null,
    })),
    ...equipment.maintenanceLogs.map((item) => ({
      id: item.id,
      date: item.date,
      title: item.title,
      type: `Manutenção ${typeLabel(item.type).toLowerCase()}`,
      by: item.performedBy ?? item.user?.name ?? item.supplier ?? "Sem responsável",
      description: item.description ?? item.notes ?? "Sem descrição",
      result: item.nextDate ? `Próxima: ${formatDate(item.nextDate)}` : null,
      cost: item.cost,
    })),
    ...equipment.calibrationLogs.map((item) => ({
      id: item.id,
      date: item.calibrationDate,
      title: item.title,
      type: "Calibração",
      by: item.certificateNo ?? "Sem certificado",
      description: item.result ?? item.notes ?? "Sem resultado",
      result: item.approved ? "Aprovado" : "Reprovado",
      cost: null,
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());

  return (
    <AppShell activeHref="/equipamentos">
      <PageHeader
        eyebrow="Ficha de equipamento"
        title={equipment.name}
        description="Consulta o cadastro, as checklists internas e o histórico das intervenções efetuadas."
        action={
          <div className="flex flex-wrap gap-2">
            {canHsa(intervalEditorUser) && <Link href={`/hsa/gases/${equipment.id}`} className={buttonClass}><ShieldCheck size={17}/>Gases fluorados</Link>}
            {maintenancePlan(equipment.code).some((group) => !isCleaning(group.key)) && (
              <Link href={dailyPath(equipment.id)} className={buttonClass}>
                <ClipboardCheck size={17} /> Plano preventivo
              </Link>
            )}
            {equipment.code === "GER_2" && equipment.parentEquipment?.code === "EST_1" && (
              <Link href={`${dailyPath(equipment.parentEquipment.id)}?grupo=bimonthly`} className={buttonClass}>
                <ClipboardCheck size={17} /> Plano preventivo da EST_1
              </Link>
            )}
            {maintenancePlan(equipment.code).some((group) => isCleaning(group.key)) && (
              <Link href={`${dailyPath(equipment.id)}?grupo=cleaning-daily`} className={buttonClass}>
                <ClipboardCheck size={17} /> Limpezas
              </Link>
            )}
            {canEditIntervals && isEquipmentOperational && (
              <Link href={`/manutencao?equipmentId=${encodeURIComponent(equipment.id)}&agendar=1`} className={buttonClass}>
                <ClipboardCheck size={17} /> Agendar manutenção
              </Link>
            )}
            {activeTemplate && (
              <Link
                href={`/equipamentos/${equipment.id}/checklist-interna`}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-teal-300 px-4 text-sm font-semibold text-zinc-950 transition hover:bg-teal-200"
              >
                <ClipboardCheck size={17} />
                Checklist interna
              </Link>
            )}

            <Link
              href="/equipamentos"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-4 text-sm font-semibold text-zinc-100 transition hover:border-teal-300/50"
            >
              <ArrowLeft size={17} />
              Equipamentos
            </Link>
          </div>
        }
      />

      {query.erro && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-sm font-semibold text-rose-100">
          {query.erro}
        </div>
      )}

<section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
  <Panel>
    <p className="text-sm text-zinc-500">Despesas</p>
    <p className="mt-2 text-3xl font-semibold text-amber-200">
      {formatCurrency(equipmentExpenseTotal)}
    </p>
  </Panel>

  <Panel>
    <p className="text-sm text-zinc-500">Tickets</p>
    <p className="mt-2 text-3xl font-semibold text-cyan-200">
      {formatCurrency(ticketCostTotal)}
    </p>
  </Panel>

  <Panel>
    <p className="text-sm text-zinc-500">Tickets abertos</p>
    <p className="mt-2 text-3xl font-semibold text-orange-300">
      {openTicketsCount}
    </p>
  </Panel>

  <Panel>
    <p className="text-sm text-zinc-500">Manutenções iniciadas</p>
    <p className="mt-2 text-3xl font-semibold text-teal-300">
      {activeWorkOrdersCount}
    </p>
  </Panel>

  <Panel>
    <p className="text-sm text-zinc-500">Gasto em manutenções</p>
    <p className="mt-2 text-3xl font-semibold text-lime-200">
      {formatCurrency(maintenanceCostTotal)}
    </p>
  </Panel>
</section>

      {hasEquipmentFamily ? (
        <Panel>
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div className="flex items-center gap-3">
              <GitBranch size={22} className="text-orange-300" />
              <div>
                <h2 className="text-xl font-semibold text-zinc-50">Família do equipamento</h2>
                <p className="mt-1 text-sm text-zinc-500">
                  Relação entre equipamento principal e subconjuntos associados.
                </p>
              </div>
            </div>
            <span className="rounded-lg border border-orange-300/25 bg-orange-300/10 px-3 py-2 text-sm font-semibold text-orange-100">
              {equipment.childEquipment.length} associado{equipment.childEquipment.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {equipment.parentEquipment ? (
              <Link
                href={`/equipamentos/${equipment.parentEquipment.id}`}
                className="rounded-lg border border-cyan-300/25 bg-cyan-300/10 p-4 transition hover:border-cyan-200/60"
              >
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-cyan-200">Equipamento principal</p>
                <h3 className="mt-2 font-semibold text-zinc-50">{equipment.parentEquipment.name}</h3>
                <p className="mt-1 text-sm text-zinc-400">{equipment.parentEquipment.code ?? "Sem código"}</p>
              </Link>
            ) : (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/55 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">Equipamento principal</p>
                <h3 className="mt-2 font-semibold text-zinc-100">Este é o equipamento principal</h3>
                <p className="mt-1 text-sm text-zinc-500">Os subconjuntos aparecem ao lado.</p>
              </div>
            )}

            <div className="rounded-lg border border-zinc-800 bg-zinc-950/55 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-orange-200">Subconjuntos associados</p>
              {equipment.childEquipment.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500">Sem equipamentos associados.</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {equipment.childEquipment.map((child) => (
                    <Link
                      key={child.id}
                      href={`/equipamentos/${child.id}`}
                      className="inline-flex max-w-full items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-sm font-semibold text-zinc-100 transition hover:border-orange-300/60"
                    >
                      <span className="truncate">{child.name}</span>
                      <span className="text-xs font-medium text-zinc-500">{child.code ?? "s/código"}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Panel>
      ) : null}

      <section className="grid gap-4 xl:grid-cols-2">
        <Panel>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-3">
              <ClipboardCheck size={22} className="text-amber-300" />
              <div>
                <h2 className="text-xl font-semibold text-zinc-50">OPs programadas</h2>
                <p className="mt-1 text-sm text-zinc-500">Agendamentos ainda por executar neste equipamento.</p>
              </div>
            </div>
            <span className="rounded-lg border border-amber-300/25 bg-amber-300/10 px-3 py-2 text-sm font-semibold text-amber-100">
              {programmedSchedules.length}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {programmedSchedules.length === 0 ? (
              <EmptyState title="Sem OPs programadas" description="Não há manutenções programadas por executar neste equipamento." />
            ) : (
              programmedSchedules.map((schedule) => (
                <article key={schedule.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-300">
                        {formatDate(schedule.scheduledAt)} · {frequencyLabel(schedule.frequency)}
                      </p>
                      <h3 className="mt-2 font-semibold text-zinc-100">{schedule.title}</h3>
                      <p className="mt-1 text-sm text-zinc-500">
                        {typeLabel(schedule.type)} · {scheduleStatusLabel(schedule.status)}
                      </p>
                    </div>
                    <span className={`inline-flex w-fit rounded-lg border px-3 py-2 text-xs font-semibold ${workOrderStatusClass(schedule.workOrder?.status ?? "OPEN")}`}>
                      {schedule.workOrder ? `${schedule.workOrder.number} · ${workOrderStatusLabel(schedule.workOrder.status)}` : "OP por abrir"}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Link
                      href={canEditIntervals ? {
                        pathname: "/manutencao",
                        query: {
                          view: "month",
                          date: schedule.scheduledAt.toISOString().slice(0, 10),
                          equipmentId: equipment.id,
                          scheduleId: schedule.id,
                        },
                        hash: `agendamento-${schedule.id}`,
                      } : `/manutencao/${schedule.id}`}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-semibold text-zinc-100 transition hover:border-amber-300/60"
                    >
                      <ExternalLink size={14} />
                      {canEditIntervals ? "Editar agendamento" : "Abrir"}
                    </Link>
                    {schedule.description && <p className="text-sm text-zinc-500">{schedule.description}</p>}
                  </div>
                </article>
              ))
            )}
          </div>
        </Panel>

        <Panel>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-3">
              <History size={22} className="text-teal-300" />
              <div>
                <h2 className="text-xl font-semibold text-zinc-50">OPs efetuadas</h2>
                <p className="mt-1 text-sm text-zinc-500">Ordens de serviço concluídas ou validadas neste equipamento.</p>
              </div>
            </div>
            <span className="rounded-lg border border-teal-300/25 bg-teal-300/10 px-3 py-2 text-sm font-semibold text-teal-100">
              {completedWorkOrders.length}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {completedWorkOrders.length === 0 ? (
              <EmptyState title="Sem OPs efetuadas" description="Quando forem concluídas ou validadas, as OPs deste equipamento aparecem aqui." />
            ) : (
              completedWorkOrders.map((workOrder) => (
                <article key={workOrder.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-teal-300">
                        {workOrder.number} · {typeLabel(workOrder.type)}
                      </p>
                      <h3 className="mt-2 font-semibold text-zinc-100">{workOrder.title}</h3>
                      <p className="mt-1 text-sm text-zinc-500">
                        Fechada: {formatDate(workOrder.closedAt)} · Validada: {formatDate(workOrder.validatedAt)}
                      </p>
                    </div>
                    <span className={`inline-flex w-fit rounded-lg border px-3 py-2 text-xs font-semibold ${workOrderStatusClass(workOrder.status)}`}>
                      {workOrderStatusLabel(workOrder.status)}
                    </span>
                  </div>

                  <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
                      <dt className="text-xs text-zinc-500">Tempo</dt>
                      <dd className="mt-1 font-semibold text-zinc-100">{durationLabel(workOrder.totalWorkSeconds)}</dd>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
                      <dt className="text-xs text-zinc-500">Custo</dt>
                      <dd className="mt-1 font-semibold text-cyan-200">{formatCurrency(workOrder.maintenanceLog?.cost)}</dd>
                    </div>
                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
                      <dt className="text-xs text-zinc-500">Resultado</dt>
                      <dd className="mt-1 font-semibold text-zinc-100">{workOrder.result ?? "Sem resultado"}</dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {workOrder.scheduleId && (
                      <Link
                        href={`/manutencao/${workOrder.scheduleId}`}
                        className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-semibold text-zinc-100 transition hover:border-teal-300/60"
                      >
                        <ExternalLink size={14} />
                        Abrir OP
                      </Link>
                    )}
                    <p className="text-sm text-zinc-500">
                      {workOrder.performedBy ? `Feito por ${workOrder.performedBy}` : "Sem responsável registado"}
                      {workOrder.schedule?.scheduledAt ? ` · Agendada para ${formatDate(workOrder.schedule.scheduledAt)}` : ""}
                    </p>
                  </div>
                </article>
              ))
            )}
          </div>
        </Panel>
      </section>

      <section className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <Panel>
          <div className="flex items-center gap-3">
            <Ruler
              size={22}
              className={equipment.isMeasurementMonitoring ? "text-lime-300" : "text-zinc-500"}
            />
            <h2 className="text-xl font-semibold text-zinc-50">Cadastro</h2>
          </div>

          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {[
              ["Código interno", equipment.code ?? "Sem código"],
              ["Tipo de equipamento", equipment.equipmentType?.name ?? "Sem tipo"],
              ["Data de aquisição", formatDate(equipment.purchaseDate)],
              ["Fornecedor", equipment.supplier ?? "Sem fornecedor"],
              ["Localização", equipment.location ?? "Sem localização"],
              ["Dep. responsável", equipment.responsibleDepartment ?? "Sem departamento"],
              ["Fabricante / Marca", equipment.brand ?? "Sem marca"],
              ["Modelo", equipment.model ?? "Sem modelo"],
              ["N.º de série", equipment.serialNumber ?? "Sem n.º série"],
              ["Medição e monitorização", equipment.isMeasurementMonitoring ? "Sim" : "Não"],
              ["Requisitos regulamentares", equipment.regulatoryRequirements ? "Sim" : "Não"],
              ["Se sim, quais", equipment.regulatoryDetails ?? "Sem requisitos definidos"],
              ["DL50 aplicável", equipment.requiresDl50 ? "Sim" : "Não"],
              ["Estado", equipment.status],
              ["Faz parte de", equipment.parentEquipment?.name ?? "Sem equipamento-pai"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                <dt className="text-xs text-zinc-500">{label}</dt>
                <dd className="mt-1 text-sm font-medium text-zinc-100">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>

        <Panel>
  <div className="flex items-center gap-3">
    <ClipboardCheck size={22} className="text-teal-300" />
    <h2 className="text-xl font-semibold text-zinc-50">Planos de intervenção</h2>
  </div>

  <div className="mt-4 space-y-4">
    {visibleMaintenanceSchedules.length > 0 && (
  <div className="grid gap-3 md:grid-cols-2">
    {visibleMaintenanceSchedules.map((schedule) => (
          <article key={schedule.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
  <div className="flex items-start justify-between gap-3">
    <div>
      <h3 className="font-semibold text-zinc-100">
        {schedule.title}
      </h3>
      <p className="mt-1 text-sm text-teal-300">
        Periodicidade: {frequencyLabel(schedule.frequency)}
      </p>
    </div>

    <span
      className={
        schedule.workOrder
          ? "rounded-md bg-teal-300/10 px-2 py-1 text-xs text-teal-200"
          : "rounded-md bg-zinc-800 px-2 py-1 text-xs text-zinc-400"
      }
    >
      {schedule.workOrder ? "OP criada" : "Agendado"}
    </span>
  </div>

  <p className="mt-3 text-sm leading-6 text-zinc-400">
    {schedule.description ?? "Sem descrição"}
  </p>

  <p className="mt-2 text-xs text-zinc-500">
    Próxima data: {formatDate(schedule.scheduledAt)}
  </p>
  {canEditIntervals && !schedule.workOrder && schedule.status === "SCHEDULED" && (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-semibold text-teal-300">Alterar periodicidade / data</summary>
      <form action={updateEquipmentMaintenanceInterval} className="mt-3 grid gap-3">
        <input type="hidden" name="id" value={schedule.id} />
        <input type="hidden" name="equipmentId" value={equipment.id} />
        <label className="grid gap-1 text-sm">Periodicidade
          <select name="frequency" defaultValue={schedule.frequency} className={inputClass}>
            {["DAILY", "WEEKLY", "MONTHLY", "EVERY_TWO_MONTHS", "QUARTERLY", "FOUR_MONTHLY", "SEMIANNUAL", "ANNUAL", "BIENNIAL", "FIVE_YEAR"].map((frequency) => <option key={frequency} value={frequency}>{frequencyLabel(frequency)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Próxima data
          <input type="date" name="scheduledAt" required defaultValue={new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(schedule.scheduledAt)} className={inputClass} />
        </label>
        <p className="text-xs text-zinc-400">Altera apenas este agendamento. Os outros agendamentos e as OPs existentes mantêm-se.</p>
        <button className={buttonClass}>Guardar periodicidade</button>
      </form>
    </details>
  )}
  {schedule.workOrder && <p className="mt-3 text-xs text-zinc-500">Já existe uma OP. Altera a periodicidade num próximo agendamento sem OP.</p>}

</article>
        ))}
      </div>
    )}

    {activeTemplate && activeTemplate.items.length > 0 && (
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
        <p className="mb-3 text-sm font-semibold uppercase tracking-[0.14em] text-zinc-500">
          Checklist associada
        </p>

        <div className="space-y-2">
          {activeTemplate.items.map((item) => (
            <div key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
              <p className="text-sm font-semibold text-zinc-100">
                {item.order}. {item.check}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {item.expectedCondition}
                {item.photoRequired ? " · Foto obrigatória" : ""}
              </p>
            </div>
          ))}
        </div>
      </div>
    )}

    {visibleMaintenanceSchedules.length === 0 &&
 (!activeTemplate || activeTemplate.items.length === 0) && (
      <EmptyState
        title="Sem planos definidos"
        description="Este equipamento ainda não tem planos nem checklist associada."
      />
    )}
  </div>
</Panel>
      </section>

      {equipment.requiresDl50 && (
        <>
          <section className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
            <Panel className="min-w-0">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-center gap-3">
                  <ShieldCheck size={22} className="text-teal-300" />
                  <div>
                    <h2 className="text-xl font-semibold text-zinc-50">DL50</h2>
                    <p className="mt-1 text-sm text-zinc-500">Estado de conformidade e evidência documental.</p>
                  </div>
                </div>
                <span className={`inline-flex w-fit rounded-lg border px-3 py-2 text-sm font-semibold ${dl50StatusClass(latestDl50Assessment?.status)}`}>
                  {dl50StatusLabel(latestDl50Assessment?.status)}
                </span>
              </div>

              <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                  <dt className="text-xs text-zinc-500">Estado</dt>
                  <dd className="mt-1 font-semibold text-zinc-100">{dl50StatusLabel(latestDl50Assessment?.status)}</dd>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                  <dt className="text-xs text-zinc-500">Atualizado em</dt>
                  <dd className="mt-1 font-semibold text-zinc-100">{formatDate(latestDl50Assessment?.updatedAt ?? null)}</dd>
                </div>
              </dl>

              {latestDl50Assessment?.conclusion && (
                <p className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 text-sm leading-6 text-zinc-300">
                  {latestDl50Assessment.conclusion}
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                <DetailsOpenButton targetId="dl50-equipamento" className={buttonClass}>
                  <FileText size={16} />
                  Atualizar DL50 / documento
                </DetailsOpenButton>
                {latestDl50Document?.fileUrl && (
                  <a
                    href={latestDl50Document.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-sky-300/35 bg-sky-300/10 px-4 text-sm font-semibold text-sky-100 transition hover:border-sky-200"
                  >
                    <ExternalLink size={16} />
                    Abrir documento
                  </a>
                )}
              </div>
            </Panel>

            <Panel className="min-w-0">
              <div className="flex items-center gap-3">
                <ClipboardCheck size={22} className="text-cyan-300" />
                <h2 className="text-xl font-semibold text-zinc-50">Comentários DL50</h2>
              </div>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {[
                  ["Comentários", latestDl50Assessment?.article1Notes ?? "Sem comentários"],
                  ["Ações / pendências", latestDl50Assessment?.article2Notes ?? "Sem ações registadas"],
                  ["Notas do documento", latestDl50Assessment?.article3Notes ?? "Sem notas"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                    <p className="text-xs text-zinc-500">{label}</p>
                    <p className="mt-2 text-sm leading-6 text-zinc-300">{value}</p>
                  </div>
                ))}
              </div>
            </Panel>
          </section>

          <DetailsPopup id="dl50-equipamento" title="Atualizar DL50" maxWidth="max-w-4xl">
            <Panel>
              <div className="flex items-center gap-3 pr-32">
                <ShieldCheck size={22} className="text-teal-300" />
                <div>
                  <h2 className="text-xl font-semibold text-zinc-50">Atualizar DL50</h2>
                  <p className="mt-1 text-sm text-zinc-500">{equipment.name}</p>
                </div>
              </div>

              <form action={saveEquipmentDl50Summary} className="mt-5 grid gap-3 md:grid-cols-2">
                <input type="hidden" name="equipmentId" value={equipment.id} />

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Estado DL50</span>
                  <select name="status" className={inputClass} defaultValue={latestDl50Assessment?.status ?? "DRAFT"}>
                    <option value="DRAFT">A avaliar</option>
                    <option value="CONFORM">Conforme</option>
                    <option value="NEEDS_ACTION">Não conforme</option>
                  </select>
                </label>

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Conclusão</span>
                  <input name="conclusion" className={inputClass} defaultValue={latestDl50Assessment?.conclusion ?? ""} placeholder="Resumo da avaliação" />
                </label>

                <label className="space-y-2 md:col-span-2">
                  <span className="text-sm font-medium text-zinc-300">Comentários</span>
                  <textarea name="generalComments" className={textareaClass} defaultValue={latestDl50Assessment?.article1Notes ?? ""} placeholder="Comentários gerais" />
                </label>

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Ações / pendências</span>
                  <textarea name="actionComments" className={textareaClass} defaultValue={latestDl50Assessment?.article2Notes ?? ""} placeholder="O que falta corrigir ou confirmar" />
                </label>

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Notas do documento</span>
                  <textarea name="evidenceComments" className={textareaClass} defaultValue={latestDl50Assessment?.article3Notes ?? ""} placeholder="Notas sobre a evidência anexada" />
                </label>

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Nome do documento</span>
                  <input
                    name="documentTitle"
                    className={inputClass}
                    defaultValue={latestDl50Document?.title ?? ""}
                    placeholder="Ex.: DL50 máquina de paletização"
                  />
                </label>

                <label className="space-y-2">
                  <span className="text-sm font-medium text-zinc-300">Link do documento</span>
                  <input
                    name="documentUrl"
                    className={inputClass}
                    defaultValue={latestDl50Document?.fileUrl ?? ""}
                    placeholder="https://..."
                  />
                </label>

                <div className="md:col-span-2">
                  <button className={buttonClass}>Guardar DL50</button>
                </div>
              </form>
            </Panel>
          </DetailsPopup>
        </>
      )}

      <Panel>
        <div className="flex items-center gap-3">
          <Receipt size={22} className="text-sky-300" />
          <div>
            <h2 className="text-xl font-semibold text-zinc-50">Documentos do equipamento</h2>
            <p className="mt-1 text-sm text-zinc-500">Evidências, certificados, faturas e avaliações associadas a este cadastro.</p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {equipment.documents.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3">
              <EmptyState title="Sem documentos associados" description="Quando associares documentos ao equipamento, ficam visíveis aqui." />
            </div>
          ) : (
            equipment.documents.map((document) => (
              <article key={document.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-sky-300">
                  {documentTypeLabels[document.type] ?? document.type}
                </p>
                <h3 className="mt-2 font-semibold text-zinc-100">{document.title}</h3>
                <p className="mt-2 text-sm text-zinc-500">Criado em: {formatDate(document.createdAt)}</p>
                {document.fileUrl && (
                  <a href={document.fileUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-semibold text-sky-300">
                    Abrir documento
                  </a>
                )}
              </article>
            ))
          )}
        </div>
      </Panel>

      <section className="grid gap-4 xl:grid-cols-2">
        <Panel>
          <div className="flex items-center gap-3">
            <Package size={22} className="text-orange-300" />
            <h2 className="text-xl font-semibold text-zinc-50">Equipamentos associados</h2>
          </div>
          <div className="mt-4 space-y-3">
            {equipment.childEquipment.length === 0 ? (
              <EmptyState title="Sem equipamentos associados" description="Associa compressores, tanques, secadores ou subconjuntos pelo campo equipamento-pai." />
            ) : (
              equipment.childEquipment.map((child) => (
                <Link key={child.id} href={`/equipamentos/${child.id}`} className="block rounded-lg border border-zinc-800 bg-zinc-950/65 p-4 transition hover:border-orange-300/50">
                  <h3 className="font-semibold text-zinc-100">{child.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{child.code ?? "Sem codigo"}</p>
                </Link>
              ))
            )}
          </div>
        </Panel>

        <Panel>
          <div className="flex items-center gap-3">
            <Ruler size={22} className="text-lime-300" />
            <h2 className="text-xl font-semibold text-zinc-50">Equipamentos de calibracao associados</h2>
          </div>
          <div className="mt-4 space-y-3">
            {equipment.childEquipment.filter((child) => child.isMeasurementMonitoring).length === 0 ? (
              <EmptyState title="Sem equipamentos de calibracao associados" description="Quando um equipamento de medicao fizer parte deste conjunto, aparece aqui." />
            ) : (
              equipment.childEquipment.filter((child) => child.isMeasurementMonitoring).map((child) => (
                <Link key={child.id} href={`/equipamentos/${child.id}`} className="block rounded-lg border border-zinc-800 bg-zinc-950/65 p-4 transition hover:border-lime-300/50">
                  <h3 className="font-semibold text-zinc-100">{child.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{child.code ?? "Sem codigo"}</p>
                </Link>
              ))
            )}
          </div>
        </Panel>
      </section>

      {canConfigureProductionEquipment(intervalEditorUser) && <section className="space-y-3 border-y border-zinc-800 py-5">
        <h2 className="text-xl font-semibold">Disponível na criação de lotes de produção</h2>
        <ProductionEquipmentSelector equipment={[productionOption]} revision={productionEquipmentRevision([productionOption])} scopeId={equipment.id} />
      </section>}

      <Panel>
        <div className="flex items-center gap-3">
          <ClipboardCheck size={22} className="text-teal-300" />
          <h2 className="text-xl font-semibold text-zinc-50">Atualizar cadastro</h2>
        </div>

        <form action={updateEquipmentBasics} className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <input type="hidden" name="equipmentId" value={equipment.id} />
          <input name="name" required className={inputClass} defaultValue={equipment.name} placeholder="Nome do equipamento" />
          <input name="code" className={inputClass} defaultValue={equipment.code ?? ""} placeholder="Código interno" />
          <input name="purchaseDate" type="date" className={inputClass} defaultValue={dateInputValue(equipment.purchaseDate)} />
          <input name="supplier" className={inputClass} defaultValue={equipment.supplier ?? ""} placeholder="Fornecedor" />
          <input name="location" className={inputClass} defaultValue={equipment.location ?? ""} placeholder="Localização" />
          <input name="responsibleDepartment" className={inputClass} defaultValue={equipment.responsibleDepartment ?? ""} placeholder="Dep. responsável" />
          <input name="brand" className={inputClass} defaultValue={equipment.brand ?? ""} placeholder="Fabricante / Marca" />
          <input name="model" className={inputClass} defaultValue={equipment.model ?? ""} placeholder="Modelo" />
          <input name="serialNumber" className={inputClass} defaultValue={equipment.serialNumber ?? ""} placeholder="N.º de série" />

          <select name="equipmentTypeId" className={inputClass} defaultValue={equipment.equipmentTypeId ?? ""}>
            <option value="">Sem tipo/checklist associado</option>
            {equipmentTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>

          <select name="parentEquipmentId" className={inputClass} defaultValue={equipment.parentEquipmentId ?? ""}>
            <option value="">Sem equipamento-pai</option>
            {equipmentOptions
              .filter((item) => item.id !== equipment.id)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}{item.code ? ` - ${item.code}` : ""}
                </option>
              ))}
          </select>

          <select name="isMeasurementMonitoring" className={inputClass} defaultValue={equipment.isMeasurementMonitoring ? "true" : "false"}>
            <option value="false">Não é equipamento de medição/monitorização</option>
            <option value="true">É equipamento de medição/monitorização</option>
          </select>

          <label className="space-y-2">
            <span className="text-sm font-medium text-zinc-300">DL50 aplicável?</span>
            <select name="requiresDl50" className={inputClass} defaultValue={equipment.requiresDl50 ? "true" : "false"}>
              <option value="false">Não</option>
              <option value="true">Sim</option>
            </select>
          </label>

          <label className="space-y-2">
            <span className="text-sm font-medium text-zinc-300">Requisitos regulamentares?</span>
            <select name="regulatoryRequirements" className={inputClass} defaultValue={equipment.regulatoryRequirements ? "true" : "false"}>
              <option value="false">Não</option>
              <option value="true">Sim</option>
            </select>
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="text-sm font-medium text-zinc-300">Se sim, quais?</span>
            <textarea
              name="regulatoryDetails"
              className={textareaClass}
              defaultValue={equipment.regulatoryDetails ?? ""}
              placeholder="Ex.: diretiva, regulamento, requisito legal ou norma aplicável"
            />
          </label>

          <input name="category" className={inputClass} defaultValue={equipment.category} placeholder="Categoria" />

          <select name="status" className={inputClass} defaultValue={equipment.status}>
            <option value="ACTIVE">Ativo</option>
            <option value="MAINTENANCE">Em manutenção</option>
            <option value="INACTIVE">Inativo</option>
            <option value="DISCARDED">Abatido</option>
          </select>

          <input name="warrantyUntil" type="date" className={inputClass} defaultValue={dateInputValue(equipment.warrantyUntil)} />

          <textarea
            name="notes"
            className={`${textareaClass} md:col-span-2 xl:col-span-3`}
            defaultValue={equipment.notes ?? ""}
            placeholder="Notas gerais do equipamento"
          />

          <div className="md:col-span-2 xl:col-span-3">
            <button className={buttonClass}>Guardar alterações</button>
          </div>
        </form>
      </Panel>

      <Panel>
        <div className="flex items-center gap-3">
          <Receipt size={22} className="text-amber-300" />
          <h2 className="text-xl font-semibold text-zinc-50">Despesas associadas</h2>
        </div>

        <div className="mt-4 rounded-lg border border-amber-300/20 bg-amber-300/10 p-4">
          <p className="text-sm text-amber-100/70">Total registado neste equipamento</p>
          <p className="mt-1 text-3xl font-semibold text-amber-200">{formatCurrency(equipmentExpenseTotal)}</p>
        </div>

        <div className="mt-4 space-y-3">
          {equipment.expenses.length === 0 ? (
            <EmptyState
              title="Sem despesas associadas"
              description="Quando associares despesas a este equipamento, elas aparecem aqui com a respetiva fatura."
            />
          ) : (
            equipment.expenses.map((expense) => {
              const invoice = expense.documents.find((document) => document.type === "INVOICE" && document.fileUrl);

              return (
                <Link
                  key={expense.id}
                  href={`/despesas/${expense.id}`}
                  className="block rounded-lg border border-zinc-800 bg-zinc-950/65 p-4 transition hover:border-amber-300/50"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-semibold text-zinc-100">{expense.title}</h3>
                      <p className="mt-1 text-sm text-zinc-500">{expense.supplier ?? expense.category}</p>
                      {invoice && <p className="mt-1 text-xs font-medium text-sky-300">Fatura associada</p>}
                    </div>

                    <div className="text-left sm:text-right">
                      <p className="font-semibold text-amber-300">{formatCurrency(expense.amount)}</p>
                      <p className="mt-1 text-xs text-zinc-500">{formatDate(expense.date)}</p>
                    </div>
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </Panel>

      <Panel>
        <div className="flex items-center gap-3">
          <Ruler size={22} className="text-lime-300" />
          <h2 className="text-xl font-semibold text-zinc-50">Calibracoes e certificados</h2>
        </div>

        <div className="mt-4 space-y-3">
          {equipment.calibrationLogs.length === 0 ? (
            <EmptyState title="Sem calibracoes registadas" description="Quando este equipamento tiver certificados de calibracao, ficam visiveis aqui." />
          ) : (
            equipment.calibrationLogs.map((log) => {
              const certificate = log.documents.find((document) => document.type === "CERTIFICATE" && document.fileUrl);
              return (
                <article key={log.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-semibold text-zinc-100">{log.title}</h3>
                      <p className="mt-1 text-sm text-zinc-500">{log.certificateNo ?? "Sem certificado"} - {log.result ?? "Sem resultado"}</p>
                      {certificate && (
                        <a href={certificate.fileUrl ?? "#"} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-sky-300">
                          Abrir certificado
                        </a>
                      )}
                    </div>
                    <div className="text-left sm:text-right">
                      <p className={log.approved ? "text-sm font-semibold text-emerald-300" : "text-sm font-semibold text-rose-300"}>
                        {log.approved ? "Aprovado" : "Reprovado"}
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">Prox.: {formatDate(log.nextDueDate)}</p>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </Panel>

      <Panel>
        <div className="flex items-center gap-3">
          <Package size={22} className="text-amber-300" />
          <h2 className="text-xl font-semibold text-zinc-50">Peças e consumíveis associados</h2>
        </div>

        <div className="mt-4 space-y-3">
          {equipment.consumables.length === 0 ? (
            <EmptyState
              title="Sem stock associado"
              description="Quando associares peças ou consumíveis a este equipamento, eles aparecem aqui."
            />
          ) : (
            equipment.consumables.map((item) => (
              <article key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 className="font-semibold text-zinc-100">{item.name}</h3>
                    <p className="mt-1 text-sm text-zinc-500">
                      {item.category} - {item.location ?? "sem localização"}
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="font-semibold text-amber-300">
                      {String(item.currentStock)} {item.unit}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Mínimo: {String(item.minimumStock)} {item.unit}
                    </p>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </Panel>

      <Panel>
        <div className="flex items-center gap-3">
          <ClipboardCheck size={22} className="text-sky-300" />
          <h2 className="text-xl font-semibold text-zinc-50">Checklists internas preenchidas</h2>
        </div>

        <div className="mt-4 space-y-3">
          {equipment.internalMaintenanceRecords.length === 0 ? (
            <EmptyState
              title="Sem checklists preenchidas"
              description="Quando executares a manutenção interna por checklist, os registos aparecem aqui com respostas e fotos."
            />
          ) : (
            equipment.internalMaintenanceRecords.map((record) => (
              <article key={record.id} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">
                      {record.template.title}
                    </p>
                    <h3 className="mt-1 font-semibold text-zinc-100">{record.documentNo ?? "Sem documento"}</h3>
                    <p className="mt-2 text-sm text-zinc-500">
                      Responsável: {record.responsible ?? "Sem responsável"}
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="text-sm font-medium text-sky-300">{formatDate(record.performedAt)}</p>
                    <p className="mt-1 text-xs text-zinc-500">{record.responses.length} resposta(s)</p>

                    <Link
                      href={`/equipamentos/${equipment.id}/checklist-interna/${record.id}`}
                      className="mt-3 inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-semibold text-zinc-100 transition hover:border-sky-300/60"
                    >
                      <ExternalLink size={14} />
                      Abrir documento
                    </Link>
                  </div>
                </div>

                <div className="mt-4 grid gap-2 md:grid-cols-2">
                  {record.responses.slice(0, 8).map((response) => (
                    <div key={response.id} className="rounded-md border border-zinc-800 px-3 py-2 text-sm text-zinc-400">
                      <span className="font-medium text-zinc-200">{response.status}</span> · {response.item.check}
                      {response.photos.length > 0 && (
                        <span className="ml-2 text-sky-300">{response.photos.length} foto(s)</span>
                      )}
                    </div>
                  ))}
                </div>
              </article>
            ))
          )}
        </div>
      </Panel>

      <section>
        <Panel>
          <div className="flex items-center gap-3">
            <History size={22} className="text-amber-300" />
            <h2 className="text-xl font-semibold text-zinc-50">Histórico de intervenções</h2>
          </div>

          <div className="mt-4 space-y-3">
            {historyItems.length === 0 ? (
              <EmptyState
                title="Sem histórico"
                description="Quando forem feitas inspeções, manutenções ou calibrações, ficam registadas aqui."
              />
            ) : (
              historyItems.map((item) => (
                <article key={`${item.type}-${item.id}`} className="rounded-lg border border-zinc-800 bg-zinc-950/65 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">{item.type}</p>
                      <h3 className="mt-1 font-semibold text-zinc-100">{item.title}</h3>
                      <p className="mt-2 text-sm leading-6 text-zinc-400">{item.description}</p>
                      <p className="mt-2 text-sm text-zinc-500">Por: {item.by}</p>
                    </div>

                    <div className="text-left sm:text-right">
                      <p className="text-sm font-medium text-teal-300">{formatDate(item.date)}</p>
                      {item.cost !== null && <p className="mt-1 text-sm text-cyan-300">{formatCurrency(item.cost)}</p>}
                      {item.result && <p className="mt-1 text-xs text-zinc-500">{item.result}</p>}
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
        </Panel>
      </section>
    </AppShell>
  );
}
