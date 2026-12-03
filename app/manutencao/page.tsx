import Link from "next/link";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  Filter,
  Map,
  PauseCircle,
  PlayCircle,
  Plus,
  Trash2,
} from "lucide-react";

import {
  createAnnualMaintenanceSchedule,
  createExecutedMaintenanceWorkOrder,
  createManualWorkOrder,
  createWorkOrderFromSchedule,
  deleteMaintenanceLog,
  deleteMaintenanceSchedule,
  updateMaintenanceLog,
  updateMaintenanceSchedule,
} from "@/app/actions";
import { AppShell } from "@/app/components/app-shell";
import { DetailsCloseButton } from "@/app/components/details-close-button";
import { DetailsOpenButton } from "@/app/components/details-open-button";
import { ModuleCodificationField } from "@/app/components/module-codification-field";
import { buttonClass, EmptyState, inputClass, PageHeader, Panel, textareaClass } from "@/app/components/ui";
import { TicketConsumables } from "@/app/tickets/ticket-consumables";
import { workOrderStatuses } from "@/lib/work-order-search";
import { requireUser } from "@/lib/auth";
import { getMaintenanceData } from "@/lib/data";
import { formatCurrency, formatDate } from "@/lib/format";
import { isMaintenanceOutsideTolerance, isMaintenanceWithinTolerance } from "@/lib/maintenance-tolerance";

export const dynamic = "force-dynamic";

const maintenanceTypeOptions = [
  "Preventiva",
  "Corretiva",
  "Preditiva",
  "Inspeção",
  "Calibração",
  "Lubrificação",
  "Limpeza",
  "Segurança",
  "Melhoria",
  "Outro",
];

const monthNames = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const weekDayNames = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

type MaintenancePageProps = {
  searchParams: Promise<{
    view?: string;
    date?: string;
    type?: string;
    calendar?: string;
    agendar?: string;
    equipmentId?: string;
    scheduleId?: string;
  }>;
};

type ScheduleStatusInfo = {
  label: string;
  className: string;
  icon: typeof Clock;
};

function typeLabel(type: string) {
  return type === "EXTERNAL" ? "Externa" : "Interna";
}

function scheduleStatusLabel(status: string) {
  if (status === "DONE") return "Concluída";
  if (status === "CANCELED") return "Cancelada";
  return "Agendada";
}

function workOrderStatusLabel(status?: string | null) {
  if (!status) return "OP não iniciada";

  const labels: Record<string, string> = workOrderStatuses;
  return labels[status] ?? status;
}

function workOrderStatusInfo(status?: string | null): ScheduleStatusInfo {
  if (status === "IN_PROGRESS") {
    return { label: "OP iniciada", className: "border-yellow-300/35 bg-yellow-300/10 text-yellow-200", icon: PlayCircle };
  }

  if (status === "PAUSED") {
    return { label: "OP pausada", className: "border-amber-300/35 bg-amber-300/10 text-amber-200", icon: PauseCircle };
  }

  if (status === "SUSPENDED") {
    return { label: "OP suspensa", className: "border-orange-300/35 bg-orange-300/10 text-orange-200", icon: PauseCircle };
  }

  if (status === "DONE" || status === "VALIDATED") {
    return { label: workOrderStatusLabel(status), className: "border-emerald-300/35 bg-emerald-300/10 text-emerald-200", icon: CheckCircle2 };
  }

  if (status === "CANCELED") {
    return { label: "OP cancelada", className: "border-rose-300/35 bg-rose-300/10 text-rose-200", icon: AlertTriangle };
  }

  if (status === "OPEN") {
    return { label: "OP criada", className: "border-sky-300/35 bg-sky-300/10 text-sky-200", icon: Clock };
  }

  return { label: "OP não iniciada", className: "border-zinc-700 bg-zinc-900/70 text-zinc-400", icon: Clock };
}

function dateStatusInfo(scheduledAt: Date, frequency: string, scheduleStatus: string, workOrderStatus?: string | null): ScheduleStatusInfo {
  const today = new Date();
  const scheduled = new Date(scheduledAt);

  today.setHours(0, 0, 0, 0);
  scheduled.setHours(0, 0, 0, 0);

  const isClosed =
    scheduleStatus === "DONE" ||
    scheduleStatus === "CANCELED" ||
    workOrderStatus === "DONE" ||
    workOrderStatus === "VALIDATED" ||
    workOrderStatus === "CANCELED";

  if (isClosed) return { label: "Fechada", className: "border-emerald-300/35 bg-emerald-300/10 text-emerald-200", icon: CheckCircle2 };
  if (isMaintenanceOutsideTolerance(scheduled, frequency, today)) return { label: "Fora da data", className: "border-rose-300/35 bg-rose-300/10 text-rose-200", icon: AlertTriangle };
  if (isMaintenanceWithinTolerance(scheduled, frequency, today)) return { label: "Dentro da tolerância", className: "border-teal-300/35 bg-teal-300/10 text-teal-200", icon: CheckCircle2 };

  return { label: "Programada", className: "border-zinc-700 bg-zinc-900/70 text-zinc-400", icon: Clock };
}

function isInspection(schedule: { title: string; costCenter: string | null }) {
  return `${schedule.title} ${schedule.costCenter ?? ""}`.toLowerCase().includes("inspe");
}

function isPreventiveOrCorrective(schedule: { title: string; costCenter: string | null }) {
  const value = `${schedule.title} ${schedule.costCenter ?? ""}`.toLowerCase();
  return value.includes("prevent") || value.includes("corret");
}

function titleTone(schedule: { title: string; type: string; costCenter: string | null }) {
  if (schedule.type !== "EXTERNAL") return "text-zinc-100";
  if (isInspection(schedule)) return "text-pink-300";
  if (isPreventiveOrCorrective(schedule)) return "text-amber-300";
  return "text-zinc-100";
}

function scheduleCardTone(schedule: { scheduledAt: Date; frequency: string; status: string; workOrder?: { status: string } | null }) {
  const today = new Date();

  const workOrderStatus = schedule.workOrder?.status ?? null;
  if (isMaintenanceOutsideTolerance(schedule.scheduledAt, schedule.frequency, today) && !["DONE", "VALIDATED", "CANCELED"].includes(workOrderStatus ?? "") && schedule.status !== "DONE") {
    return "border-rose-300/50 bg-rose-950/20 hover:border-rose-300/70";
  }
  if (workOrderStatus === "IN_PROGRESS" || workOrderStatus === "PAUSED" || workOrderStatus === "SUSPENDED") {
    return "border-yellow-300/50 bg-yellow-950/20 hover:border-yellow-300/70";
  }
  if (workOrderStatus === "DONE" || workOrderStatus === "VALIDATED" || schedule.status === "DONE") {
    return "border-emerald-300/50 bg-emerald-950/20 hover:border-emerald-300/70";
  }
  return "border-zinc-800 bg-zinc-900/60 hover:border-teal-300/50";
}

function dateInputValue(date: Date | null | undefined) {
  return date ? date.toISOString().slice(0, 10) : "";
}

function calendarDateValue(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function groupByDate<T extends { scheduledAt: Date }>(items: T[]) {
  return items.reduce<Record<string, T[]>>((groups, item) => {
    const key = formatDate(item.scheduledAt);
    groups[key] = [...(groups[key] ?? []), item];
    return groups;
  }, {});
}

function sameCalendarDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function isClosedSchedule(schedule: { status: string; workOrder?: { status: string } | null }) {
  const workOrderStatus = schedule.workOrder?.status ?? null;

  return (
    schedule.status === "DONE" ||
    schedule.status === "CANCELED" ||
    workOrderStatus === "DONE" ||
    workOrderStatus === "VALIDATED" ||
    workOrderStatus === "CANCELED"
  );
}

function isOverdueOrTodaySchedule(schedule: { scheduledAt: Date; frequency: string; status: string; workOrder?: { status: string } | null }) {
  const today = new Date();
  const scheduled = new Date(schedule.scheduledAt);

  today.setHours(0, 0, 0, 0);
  scheduled.setHours(0, 0, 0, 0);

  return !isClosedSchedule(schedule) && (scheduled.getTime() <= today.getTime() || isMaintenanceOutsideTolerance(schedule.scheduledAt, schedule.frequency, today));
}

export default async function MaintenancePage({ searchParams }: MaintenancePageProps) {
  const user = await requireUser();
  const filters = await searchParams;
  const selectedView = filters.view || "month";
  const selectedDate = filters.date || new Date().toISOString().slice(0, 10);
  const selectedType = filters.type || "ALL";
  const annualCalendar = filters.calendar === "year";
  const dataView = annualCalendar ? "year" : selectedView;
  const selectedEquipmentId = filters.equipmentId || "ALL";
  const returnParams = new URLSearchParams();
  returnParams.set("view", selectedView);
  returnParams.set("date", selectedDate);
  returnParams.set("type", selectedType);
  returnParams.set("equipmentId", selectedEquipmentId);
  if (annualCalendar) returnParams.set("calendar", "year");
  const maintenanceReturnPath = `/manutencao?${returnParams}`;

  const { equipment, maintenanceLogs, schedules, consumables, users, range } = await getMaintenanceData({
    view: dataView,
    date: selectedDate,
    type: selectedType,
    equipmentId: selectedEquipmentId,
    user: { id: user.id, role: user.role },
  });
  const isStandardUser = user.role === "USER";
  const assignableUsers = users.filter((item) => ["ADMIN", "MANAGER", "USER"].includes(item.role));
  const prioritySchedules = selectedView === "month" ? schedules.filter(isOverdueOrTodaySchedule) : [];
  const priorityScheduleIds = new Set(prioritySchedules.map((schedule) => schedule.id));
  const regularSchedules = selectedView === "month" ? schedules.filter((schedule) => !priorityScheduleIds.has(schedule.id)) : schedules;
  const groupedSchedules = groupByDate([...prioritySchedules, ...regularSchedules]);
  const weekBoardDays = weekDayNames.map((name, index) => {
    const day = new Date(range.start);
    day.setDate(range.start.getDate() + index);

    return {
      name,
      date: day,
      items: schedules.filter((schedule) => sameCalendarDay(new Date(schedule.scheduledAt), day)),
    };
  });
  const selectedMonthDate = new Date(`${selectedDate}T00:00:00`);
  const selectedYear = selectedMonthDate.getFullYear();
  const selectedMonth = selectedMonthDate.getMonth();

  const schedulesByMonth = monthNames.map((month, index) => ({
    month,
    items: schedules.filter((schedule) =>
      schedule.scheduledAt.getFullYear() === selectedYear && schedule.scheduledAt.getMonth() === index,
    ),
  }));
  const monthSchedules = schedulesByMonth[selectedMonth]?.items ?? [];

  const monthStart = new Date(selectedYear, selectedMonth, 1);
  const monthEnd = new Date(selectedYear, selectedMonth + 1, 0, 23, 59, 59, 999);
  const firstMonday = new Date(monthStart);
  firstMonday.setDate(monthStart.getDate() - ((monthStart.getDay() + 6) % 7));
  const schedulesByWeek = Array.from({ length: 6 }, (_, weekIndex) => {
    const start = new Date(firstMonday);
    start.setDate(firstMonday.getDate() + weekIndex * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + weekDayNames.length - 1);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);

    return {
      title: `Semana ${weekIndex + 1}`,
      start,
      end,
      range: `${formatDate(start)} a ${formatDate(end)}`,
      items: monthSchedules.filter(({ scheduledAt }) => scheduledAt >= start && scheduledAt <= end),
    };
  }).filter((week) => week.start <= monthEnd && week.end >= monthStart);

  return (
    <AppShell activeHref="/manutencao">
      <PageHeader
        eyebrow="Ativos"
        title="Manutenção"
        description={
          isStandardUser
            ? "Cria uma OP manual para trabalhos não programados e começa a contar o tempo da intervenção."
            : "Cria manutenções internas ou externas, agenda o ano completo e consulta o mapa por dia, semana, mês ou ano."
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/manutencao/ops" className={buttonClass}>Pesquisar OPs</Link>
            <DetailsOpenButton targetId="op-manual" className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-cyan-300/35 bg-cyan-300/10 px-4 text-sm font-semibold text-cyan-100 transition hover:border-cyan-200">
              <PlayCircle size={18} />
              OP manual
            </DetailsOpenButton>
            {!isStandardUser ? (
              <>
                <DetailsOpenButton targetId="registo-executado" className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-teal-300/35 bg-teal-300/10 px-4 text-sm font-semibold text-teal-100 transition hover:border-teal-200">
                  <Plus size={18} />
                  Registo executado
                </DetailsOpenButton>
                <DetailsOpenButton targetId="agendamento-anual" className={buttonClass}>
                  <Plus size={18} />
                  Agendar ano
                </DetailsOpenButton>
              </>
            ) : null}
          </div>
        }
      />

      <section>
        <details id="op-manual" className="group">
          <summary className="hidden">OP manual</summary>
          <div className="fixed inset-0 z-50 hidden overflow-y-auto bg-black/75 p-4 backdrop-blur-sm group-open:block">
            <div className="mx-auto max-w-6xl">
              <Panel>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex items-center gap-3">
                    <PlayCircle size={22} className="text-cyan-300" />
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300">Ordem de serviço</p>
                      <h2 className="text-xl font-semibold text-zinc-50">Criar OP manual</h2>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:items-end">
                    <p className="max-w-xl text-sm text-zinc-500">
                      Cria uma OP já iniciada para trabalhos não programados, como alterações de setup, afinações ou intervenções pontuais.
                    </p>
                    <DetailsCloseButton targetId="op-manual" />
                  </div>
                </div>

                <form action={createManualWorkOrder} className="mt-4 grid gap-3 lg:grid-cols-6">
                  <select name="equipmentId" required className={`${inputClass} lg:col-span-2`}>
                    <option value="">Selecionar equipamento</option>
                    {equipment.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>

                  <input name="title" required className={`${inputClass} lg:col-span-2`} placeholder="Título da OP, ex.: Alteração de setup" />

                  <select name="type" className={inputClass}>
                    <option value="INTERNAL">Interna</option>
                    <option value="EXTERNAL">Externa</option>
                  </select>

                  <select name="costCenter" className={inputClass} defaultValue="">
                    <option value="">Tipo de manutenção</option>
                    {maintenanceTypeOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>

                  <input name="supplier" className={`${inputClass} lg:col-span-2`} placeholder="Fornecedor / equipa" />
                  <textarea name="description" className={`${textareaClass} lg:col-span-4`} placeholder="Descrição do trabalho a iniciar" />
                  <textarea name="notes" className={`${textareaClass} lg:col-span-6`} placeholder="Observações internas da OP" />

                  <button className={`${buttonClass} lg:col-span-2`}>
                    <PlayCircle size={18} />
                    Iniciar OP manual
                  </button>
                </form>
              </Panel>
            </div>
          </div>
        </details>

        {isStandardUser ? (
          <Panel>
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300">Tempo de intervenção</p>
                <h2 className="mt-2 text-2xl font-semibold text-zinc-50">OP manual</h2>
                <p className="mt-2 max-w-2xl text-sm text-zinc-500">
                  Usa esta opção para mudanças de setup, afinações e trabalhos pontuais que precisam de contar tempo.
                </p>
              </div>
              <Link href="/manutencao/ops" className={buttonClass}>Pesquisar OPs</Link>
            <DetailsOpenButton targetId="op-manual" className={buttonClass}>
                <PlayCircle size={18} />
                Iniciar OP manual
              </DetailsOpenButton>
            </div>
          </Panel>
        ) : (
          <>
        <details id="registo-executado" className="group">
          <summary className="hidden">Registo executado</summary>
          <div className="fixed inset-0 z-50 hidden overflow-y-auto bg-black/75 p-4 backdrop-blur-sm group-open:block">
            <div className="mx-auto max-w-6xl">
              <Panel>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 size={22} className="text-teal-300" />
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-300">Cadastro</p>
                      <h2 className="text-xl font-semibold text-zinc-50">Registo executado</h2>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:items-end">
                    <p className="max-w-xl text-sm text-zinc-500">
                      Regista uma intervenção já executada, com tipo, custo, fornecedor e próxima data prevista.
                    </p>
                    <DetailsCloseButton targetId="registo-executado" />
                  </div>
                </div>

                <form action={createExecutedMaintenanceWorkOrder} className="mt-4 grid gap-3 lg:grid-cols-6">
                  <select name="equipmentId" required className={`${inputClass} lg:col-span-2`}>
                    <option value="">Selecionar equipamento</option>
                    {equipment.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>

                  <input name="title" required className={`${inputClass} lg:col-span-2`} placeholder="Intervenção executada" />

                  <select name="type" className={inputClass}>
                    <option value="INTERNAL">Interna</option>
                    <option value="EXTERNAL">Externa</option>
                  </select>

                  <select name="costCenter" className={inputClass} defaultValue="">
                    <option value="">Tipo de manutenção</option>
                    {maintenanceTypeOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>

                  <input name="supplier" className={`${inputClass} lg:col-span-2`} placeholder="Fornecedor / técnico" />
                  <input name="performedBy" className={`${inputClass} lg:col-span-2`} placeholder="Feito por" />
                  <input name="amount" className={inputClass} placeholder="Custo" />
                  <select name="machineStopped" className={inputClass} defaultValue="NO">
                    <option value="NO">Máquina sem paragem</option>
                    <option value="YES">Máquina parada</option>
                  </select>

                  <div className="grid gap-3 sm:grid-cols-3 lg:col-span-6">
                    <label className="grid min-w-0 gap-1.5 text-sm font-medium text-zinc-300">
                      Início da intervenção (data e hora)
                      <input name="startedAt" type="datetime-local" className={inputClass} />
                    </label>
                    <label className="grid min-w-0 gap-1.5 text-sm font-medium text-zinc-300">
                      Fim da intervenção (data e hora)
                      <input name="closedAt" type="datetime-local" className={inputClass} />
                    </label>
                    <label className="grid min-w-0 gap-1.5 text-sm font-medium text-zinc-300">
                      Próxima manutenção prevista (opcional)
                      <input name="nextDate" type="date" className={inputClass} />
                    </label>
                  </div>

                  <textarea name="description" className={`${textareaClass} lg:col-span-6`} placeholder="Descrição do trabalho executado" />

                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/45 p-3 lg:col-span-6">
                    <p className="mb-3 text-sm font-semibold text-zinc-100">Consumíveis utilizados</p>
                    <TicketConsumables consumables={consumables} />
                  </div>
                  <textarea name="notes" className={`${textareaClass} lg:col-span-6`} placeholder="Observações gerais, evidências ou notas de rastreabilidade" />

                  <button className={`${buttonClass} lg:col-span-2`}>Guardar manutenção e criar OP</button>
                </form>
              </Panel>
            </div>
          </div>
        </details>

        <details id="agendamento-anual" className="group" open={filters.agendar === "1"}>
          <summary className="hidden">Agendamento anual</summary>
          <div className="fixed inset-0 z-50 hidden overflow-y-auto bg-black/75 p-4 backdrop-blur-sm group-open:block">
            <div className="mx-auto max-w-6xl">
              <Panel>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex items-center gap-3">
                    <CalendarDays size={22} className="text-cyan-300" />
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300">Planeamento</p>
                      <h2 className="text-xl font-semibold text-zinc-50">
                        Agendamento anual
                      </h2>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:items-end">
                    <p className="max-w-xl text-sm text-zinc-500">
                      Cria recorrências para o ano e consulta tudo no mapa completo abaixo.
                    </p>
                    <DetailsCloseButton targetId="agendamento-anual" />
                  </div>
                </div>

                <form action={createAnnualMaintenanceSchedule} className="mt-4 grid gap-3 lg:grid-cols-6">
                  <select name="equipmentId" required defaultValue={selectedEquipmentId === "ALL" ? "" : selectedEquipmentId} className={inputClass}>
                    <option value="">Selecionar equipamento</option>
                    {equipment.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>

                  <input name="title" required className={`${inputClass} lg:col-span-2`} placeholder="Manutenção a agendar" />

                  <select name="type" className={inputClass}>
                    <option value="INTERNAL">Interna</option>
                    <option value="EXTERNAL">Externa</option>
                  </select>

                  <select name="frequency" className={inputClass}>
                    <option value="DAILY">Diária</option>
                    <option value="WEEKLY">Semanal</option>
                    <option value="MONTHLY">Mensal</option>
                    <option value="EVERY_TWO_MONTHS">Bimestral</option>
                    <option value="QUARTERLY">Trimestral</option>
                    <option value="FOUR_MONTHLY">Quadrimestral</option>
                    <option value="SEMIANNUAL">Semestral</option>
                    <option value="ANNUAL">Anual</option>
                    <option value="BIENNIAL">Bienal (2 anos)</option>
                    <option value="FIVE_YEAR">Quinquenal (5 anos)</option>
                  </select>

                  <input name="startDate" type="date" required className={inputClass} />
                  <input
                    name="targetYear"
                    type="number"
                    min="2000"
                    max="2100"
                    className={inputClass}
                    defaultValue={selectedMonthDate.getFullYear()}
                    placeholder="Ano a agendar"
                  />
                  <input name="supplier" className={inputClass} placeholder="Fornecedor / equipa" />

                  <select name="assignedToId" className={inputClass} defaultValue="">
                    <option value="">Sem responsável definido</option>
                    {assignableUsers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>

                  <select name="costCenter" className={inputClass} defaultValue="">
                    <option value="">Tipo de manutenção</option>
                    {maintenanceTypeOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>

                  <p className="rounded-lg border border-cyan-300/20 bg-cyan-300/5 px-3 py-2 text-xs leading-5 text-cyan-100 lg:col-span-2">
                    A data inicial serve de referência. Ex.: 19/08/2026 semestral para 2027 cria fevereiro e agosto de 2027.
                  </p>

                  <textarea name="description" className={`${textareaClass} min-h-11 lg:col-span-4`} placeholder="Descrição, critério SGQ ou instrução de trabalho" />

                  <button className={`${buttonClass} lg:col-span-2`}>Criar agendamentos do ano</button>
                </form>
              </Panel>
            </div>
          </div>
        </details>

        <Panel className="@container">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-zinc-800 pb-3">
              <div>
                <div className="flex items-center gap-3">
                  <Map size={22} className="text-teal-300" />
                  <h2 className="text-xl font-semibold text-zinc-50">
                    {selectedView === "month-weeks" ? "Manutenções do mês" : "Mapa de agendamentos"}
                  </h2>
                </div>

                <p className="mt-2 text-sm text-zinc-500">
                  {formatDate(range.start)} até {formatDate(range.end)}
                </p>
              </div>

              <div className="flex w-full flex-wrap items-end gap-2 @2xl:w-auto">
                <ModuleCodificationField moduleKey="manutencao" returnPath={maintenanceReturnPath} />
                <Link
                  href={
                    annualCalendar
                      ? `/manutencao?view=${selectedView}&date=${selectedDate}&type=${selectedType}&equipmentId=${selectedEquipmentId}`
                      : `/manutencao?view=${selectedView}&date=${selectedDate}&type=${selectedType}&equipmentId=${selectedEquipmentId}&calendar=year`
                  }
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-teal-300/35 bg-teal-300/10 px-3 text-sm font-semibold text-teal-100 transition hover:border-teal-300"
                >
                  <CalendarDays size={17} aria-hidden="true" />
                  {annualCalendar ? "Voltar à lista" : "Calendário anual"}
                </Link>
              </div>
            </div>

            <form className="grid gap-2 @sm:grid-cols-2 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto] [&>*]:min-w-0">
  {annualCalendar ? <input type="hidden" name="calendar" value="year" /> : null}

  <select name="view" aria-label="Vista do calendário" defaultValue={selectedView} className={inputClass}>
    <option value="day">Dia</option>
    <option value="week">Semana</option>
    <option value="month">Mês</option>
    <option value="year">Ano</option>
  </select>

  <input name="date" type="date" aria-label="Data de referência" defaultValue={selectedDate} className={inputClass} />

  <select name="type" aria-label="Tipo de manutenção" defaultValue={selectedType} className={inputClass}>
    <option value="ALL">Todas</option>
    <option value="INTERNAL">Internas</option>
    <option value="EXTERNAL">Externas</option>
  </select>

  <select name="equipmentId" aria-label="Equipamento" defaultValue={selectedEquipmentId} className={inputClass}>
    <option value="ALL">Todos equipamentos</option>
    {equipment.map((item) => (
      <option key={item.id} value={item.id}>
        {item.name}
      </option>
    ))}
  </select>

  <button className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm font-semibold text-zinc-100 transition hover:border-teal-300/50 @sm:col-span-2 @3xl:col-span-1">
    <Filter size={17} />
    Filtrar
  </button>
</form>
          </div>

          {annualCalendar ? (
            <div className="mt-5">
              <h3 className="mb-4 text-lg font-semibold uppercase tracking-[0.14em] text-zinc-100">
                Calendário anual
              </h3>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {schedulesByMonth.map(({ month, items }, monthIndex) => {
                  const visibleItems = items.length > 5 ? items.slice(0, 4) : items.slice(0, 5);
                  const hiddenCount = Math.max(items.length - visibleItems.length, 0);
                  const monthDate = `${selectedYear}-${String(monthIndex + 1).padStart(2, "0")}-01`;

                  return (
                    <Link
                      key={month}
                      href={`/manutencao?view=month-weeks&date=${monthDate}&type=${selectedType}&equipmentId=${selectedEquipmentId}`}
                      className="min-h-42.5 overflow-hidden rounded-lg border border-teal-300/20 bg-zinc-950/60 transition hover:border-teal-300/60"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-teal-300/20 bg-teal-300/10 px-4 py-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-200">
                          {month}
                        </p>
                        <span className="text-xs tabular-nums text-teal-200" aria-label={`${items.length} agendamentos no total`}>{items.length}</span>
                      </div>

                      <div className="space-y-2 p-3">
                        {items.length === 0 ? (
                          <p className="text-xs text-zinc-600">Sem agendamentos</p>
                        ) : (
                          <>
                            {visibleItems.map((schedule) => (
                              <div
                                key={schedule.id}
                                className={`rounded-md border px-2 py-1.5 ${scheduleCardTone(schedule)}`}
                              >
                                <p className="text-[11px] font-semibold text-teal-300">
                                  {formatDate(schedule.scheduledAt)}
                                </p>
                                <p className={`break-words text-xs font-semibold leading-snug ${titleTone(schedule)}`}>
                                  {schedule.title}
                                </p>
                                <p className="break-words text-[11px] leading-snug text-zinc-500">
                                  {schedule.equipment.name}
                                </p>
                              </div>
                            ))}

                            {hiddenCount > 0 && (
                              <div className="rounded-md border border-teal-300/30 bg-teal-300/10 px-2 py-2 text-center text-xs font-semibold text-teal-200">
                                Mais {hiddenCount}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : selectedView === "month-weeks" ? (
            <div className="mt-5">
              <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-lg font-semibold uppercase tracking-[0.14em] text-zinc-100">
                  Manutenções por semana
                </h3>
                <p className="text-sm tabular-nums text-zinc-400">{monthSchedules.length} no mês</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
                {schedulesByWeek.map((week) => {
                  const visibleItems = week.items.length > 5 ? week.items.slice(0, 4) : week.items.slice(0, 5);
                  const hiddenCount = Math.max(week.items.length - visibleItems.length, 0);

                  return (
                    <div
                      key={week.title}
                      className="min-h-112 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/60"
                    >
                      <div className="flex min-h-16 items-center justify-center border-b border-teal-300/20 bg-teal-300/10 px-2 py-2">
                        <div className="text-center">
                          <h4 className="text-sm font-semibold text-zinc-50">
                            {week.title}
                          </h4>
                          <p className="mt-1 text-[10px] leading-snug text-zinc-500">{week.range}</p>
                          <p className="mt-1 text-xs tabular-nums text-zinc-400">{week.items.length} no mês</p>
                        </div>
                      </div>

                      <div className="space-y-2 p-2">
                        {week.items.length === 0 ? (
                          <p className="text-sm text-zinc-600">Sem tarefas</p>
                        ) : (
                          <>
                            {visibleItems.map((schedule) => (
                              <a
                                key={schedule.id}
                                href={`/manutencao/${schedule.id}`}
                                  className={`block rounded-lg border p-2 transition ${scheduleCardTone(schedule)}`}
                              >
                                <p className="text-xs font-semibold text-teal-300">
                                  {formatDate(schedule.scheduledAt)}
                                </p>
                                  <p className={`mt-1 break-words text-xs font-semibold leading-snug ${titleTone(schedule)}`}>
                                  {schedule.title}
                                </p>
                                  <p className="mt-1 break-words text-[11px] leading-snug text-zinc-500">
                                  {schedule.equipment.name} · {typeLabel(schedule.type)}
                                </p>
                              </a>
                            ))}

                          {hiddenCount > 0 && (
                            <Link
                              href={`/manutencao?view=week&date=${calendarDateValue(week.start)}&type=${selectedType}&equipmentId=${selectedEquipmentId}`}
                              className="block rounded-lg border border-teal-300/30 bg-teal-300/10 p-3 text-center text-sm font-semibold leading-snug text-teal-200 transition hover:border-teal-200"
                            >
                              Mais {hiddenCount}
                            </Link>
                          )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : selectedView === "week" ? (
            <div className="mt-5">
              <div className="mb-4 flex flex-col gap-1">
                <h3 className="text-lg font-semibold uppercase tracking-[0.14em] text-zinc-100">
                  Calendário semanal
                </h3>
                <p className="text-sm text-zinc-500">
                  {formatDate(weekBoardDays[0].date)} até {formatDate(weekBoardDays[weekBoardDays.length - 1].date)}
                </p>
              </div>

              <div className="grid overflow-hidden rounded-xl border border-teal-300/25 bg-zinc-950/60 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
                {weekBoardDays.map((day) => (
                  <div key={day.name} className="min-h-120 border-b border-teal-300/20 md:border-b-0 md:border-r md:last:border-r-0">
                    <Link
                      href={`/manutencao?view=day&date=${calendarDateValue(day.date)}&type=${selectedType}&equipmentId=${selectedEquipmentId}`}
                      className="block border-b border-teal-300/25 bg-teal-300/10 px-3 py-3 text-center transition hover:bg-teal-300/15"
                    >
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-950">{day.name}</p>
                      <p className="mt-1 text-[11px] font-semibold text-teal-900">{formatDate(day.date)}</p>
                      <p className="mt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-teal-950/70">
                        Ver dia
                      </p>
                    </Link>

                    <div className="min-h-104 space-y-2 bg-teal-50/10 p-3">
                      {day.items.length === 0 ? (
                        <p className="text-sm text-zinc-600">Sem manutenções</p>
                      ) : (
                        day.items.map((schedule) => (
                          <Link
                            key={schedule.id}
                            href={`/manutencao/${schedule.id}`}
                            className={`block rounded-lg border p-3 transition ${scheduleCardTone(schedule)}`}
                          >
                            <p className="text-xs font-semibold text-teal-300">{formatDate(schedule.scheduledAt)}</p>
                            <p className={`mt-1 font-semibold ${titleTone(schedule)}`}>{schedule.title}</p>
                            <p className="mt-1 text-xs text-zinc-500">{schedule.equipment.name}</p>
                            <p className="mt-2 inline-flex rounded-md border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400">
                              {typeLabel(schedule.type)}
                            </p>
                          </Link>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {schedules.length === 0 ? (
                <EmptyState
                  title="Sem agendamentos neste período"
                  description="Cria um agendamento anual ou altera o filtro para veres outros períodos."
                />
              ) : (
                <>
                  {prioritySchedules.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-rose-300/25 bg-rose-950/10 px-3 py-2">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-100">
                        <AlertTriangle size={16} aria-hidden="true" />
                        Prioridade operacional
                      </h3>
                      <p className="text-sm text-zinc-400">
                        As manutenções atrasadas e as marcadas para hoje aparecem primeiro.
                      </p>
                    </div>
                  ) : null}

                  {Object.entries(groupedSchedules).map(([date, items]) => (
                    <div key={date} className="border-b border-zinc-800 pb-3 last:border-b-0 last:pb-0">
                    <div className="mb-2 flex items-center gap-3">
                      <h3 className="font-semibold text-zinc-100">{date}</h3>
                      <span className="rounded-md bg-zinc-900 px-2 py-1 text-xs text-zinc-400">
                        {items.length} {items.length === 1 ? "agendamento" : "agendamentos"}
                      </span>
                    </div>

                    <div className={`grid items-start gap-2 ${items.length > 1 ? "@xl:grid-cols-2" : ""} ${items.length > 2 ? "@5xl:grid-cols-3" : ""}`}>
                      {items.map((schedule) => {
                        const workOrderStatus = schedule.workOrder?.status ?? null;
                        const opInfo = workOrderStatusInfo(workOrderStatus);
                        const dateInfo = dateStatusInfo(schedule.scheduledAt, schedule.frequency, schedule.status, workOrderStatus);
                        const OpIcon = opInfo.icon;
                        const DateIcon = dateInfo.icon;

                        return (
                          <details
                            key={schedule.id}
                            id={`agendamento-${schedule.id}`}
                            open={filters.scheduleId === schedule.id}
                            className={`group min-w-0 scroll-mt-24 rounded-lg border p-3 open:col-span-full open:border-teal-300/35 ${scheduleCardTone(schedule)}`}
                          >
                            <summary className="flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className={`min-w-0 break-words font-medium ${titleTone(schedule)}`}>{schedule.title}</h4>

                                  {schedule.workOrder ? (
                                    <span className="rounded-md border border-teal-300/30 bg-teal-300/10 px-2 py-1 text-xs font-semibold text-teal-200">
                                      {schedule.workOrder.number}
                                    </span>
                                  ) : null}
                                </div>

                                <p className="mt-1 text-sm text-zinc-500">{schedule.equipment.name}</p>

                                <div className="mt-3 flex flex-wrap gap-2">
                                  <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${dateInfo.className}`}>
                                    <DateIcon size={13} />
                                    {dateInfo.label}
                                  </span>

                                  <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${opInfo.className}`}>
                                    <OpIcon size={13} />
                                    {opInfo.label}
                                  </span>
                                </div>
                              </div>

                              <span className="flex shrink-0 flex-col items-end gap-2">
                                <span
                                  className={
                                    schedule.type === "EXTERNAL"
                                      ? "rounded-md bg-amber-300/10 px-2 py-1 text-xs text-amber-200"
                                      : "rounded-md bg-teal-300/10 px-2 py-1 text-xs text-teal-200"
                                  }
                                >
                                  {typeLabel(schedule.type)}
                                </span>

                                <ChevronDown size={18} className="text-teal-300 group-open:rotate-180" aria-hidden="true" />
                              </span>
                            </summary>

                            <div className="mt-3 flex flex-wrap gap-2 text-xs text-zinc-500">
                              <span className="rounded-md border border-zinc-800 px-2 py-1">
                                Agendamento: {scheduleStatusLabel(schedule.status)}
                              </span>

                              <span className="rounded-md border border-zinc-800 px-2 py-1">
                                Frequência: {schedule.frequency === "EVERY_TWO_MONTHS" ? "Bimestral" : schedule.frequency}
                              </span>

                              {schedule.costCenter ? (
                                <span className="rounded-md border border-zinc-800 px-2 py-1">CC {schedule.costCenter}</span>
                              ) : null}

                              {schedule.workOrder ? (
                                <span className="rounded-md border border-zinc-800 px-2 py-1">
                                  Estado OP: {workOrderStatusLabel(schedule.workOrder.status)}
                                </span>
                              ) : (
                                <span className="rounded-md border border-zinc-800 px-2 py-1">Sem OP criada</span>
                              )}

                              <span className="rounded-md border border-zinc-800 px-2 py-1">
                                Responsável: {schedule.assignedTo?.name ?? "sem responsável"}
                              </span>
                            </div>

                            <div className="mt-3 flex flex-wrap gap-2">
                              <a
                                href={`/manutencao/${schedule.id}`}
                                className="inline-flex h-10 items-center justify-center rounded-lg border border-zinc-800 px-3 text-sm font-semibold text-zinc-100 transition hover:border-teal-300/50"
                              >
                                Abrir agendamento
                              </a>

                              {!schedule.workOrder && (
                                <form action={createWorkOrderFromSchedule}>
                                  <input type="hidden" name="scheduleId" value={schedule.id} />
                                  <button className="inline-flex h-10 items-center justify-center rounded-lg bg-teal-300 px-3 text-sm font-semibold text-zinc-950 transition hover:bg-teal-200">
                                    Criar OP
                                  </button>
                                </form>
                              )}
                            </div>

                            <form action={updateMaintenanceSchedule} className="mt-3 grid gap-2 md:grid-cols-2">
                              <input type="hidden" name="id" value={schedule.id} />

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Equipamento
                              <select name="equipmentId" className={inputClass} defaultValue={schedule.equipmentId}>
                                {equipment.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name}
                                  </option>
                                ))}
                              </select>
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Título da intervenção
                                <input name="title" className={inputClass} defaultValue={schedule.title} />
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Tipo de manutenção
                              <select name="type" className={inputClass} defaultValue={schedule.type}>
                                <option value="INTERNAL">Interna</option>
                                <option value="EXTERNAL">Externa</option>
                              </select>
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Estado do agendamento
                              <select name="status" className={inputClass} defaultValue={schedule.status}>
                                <option value="SCHEDULED">Agendada</option>
                                <option value="DONE">Concluida</option>
                                <option value="CANCELED">Cancelada</option>
                              </select>
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Data agendada
                                <input name="scheduledAt" type="date" className={inputClass} defaultValue={dateInputValue(schedule.scheduledAt)} />
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Periodicidade
                              <select name="frequency" className={inputClass} defaultValue={schedule.frequency}>
                                <option value="MONTHLY">Mensal</option>
                                <option value="EVERY_TWO_MONTHS">Bimestral</option>
                                <option value="QUARTERLY">Trimestral</option>
                                <option value="FOUR_MONTHLY">Quadrimestral</option>
                                <option value="SEMIANNUAL">Semestral</option>
                                <option value="ANNUAL">Anual</option>
                                <option value="BIENNIAL">Bienal (2 anos)</option>
                                <option value="FIVE_YEAR">Quinquenal (5 anos)</option>
                                <option value="WEEKLY">Semanal</option>
                                <option value="DAILY">Diaria</option>
                              </select>
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Prestador de serviços / fornecedor
                                <input name="supplier" className={inputClass} defaultValue={schedule.supplier ?? ""} />
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Responsável atribuído
                              <select name="assignedToId" className={inputClass} defaultValue={schedule.assignedToId ?? ""}>
                                <option value="">Sem responsável</option>
                                {assignableUsers.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name}
                                  </option>
                                ))}
                              </select>
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300">Centro de custos
                                <input name="costCenter" className={inputClass} defaultValue={schedule.costCenter ?? ""} />
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300 md:col-span-2">Descrição da intervenção
                              <textarea
                                name="description"
                                className={textareaClass}
                                defaultValue={schedule.description ?? ""}
                                placeholder="Descricao"
                              />
                              </label>

                              <label className="grid min-w-0 gap-1 text-sm text-zinc-300 md:col-span-2">Notas
                              <textarea
                                name="notes"
                                className={textareaClass}
                                defaultValue={schedule.notes ?? ""}
                                placeholder="Notas"
                              />
                              </label>

                              <button className="inline-flex h-10 items-center justify-center rounded-lg border border-zinc-800 px-3 text-sm font-semibold text-zinc-100">
                                Editar agendamento
                              </button>
                            </form>

                            <form action={deleteMaintenanceSchedule} className="mt-2">
                              <input type="hidden" name="id" value={schedule.id} />
                              <button className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 text-xs font-semibold text-rose-200">
                                <Trash2 size={14} />
                                Eliminar agendamento
                              </button>
                            </form>
                          </details>
                        );
                      })}
                    </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </Panel>
          </>
        )}
      </section>

      {!isStandardUser ? (
      <section>
        <Panel>
          <h2 className="text-xl font-semibold text-zinc-50">Histórico</h2>

          <div className="mt-4 space-y-3">
            {maintenanceLogs.length === 0 ? (
              <EmptyState
                title="Sem manutenções registadas"
                description="Quando adicionares intervenções, o histórico por equipamento aparece aqui."
              />
            ) : (
              maintenanceLogs.map((log) => (
                <details key={log.id} className="group rounded-lg border border-zinc-800 bg-zinc-950/65 p-4 open:border-cyan-300/35">
                  <summary className="flex cursor-pointer list-none flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-semibold text-zinc-100">{log.title}</h3>
                      <p className="mt-1 text-sm text-zinc-500">
                        {log.equipment.name} · {typeLabel(log.type)} · {log.supplier ?? "sem fornecedor"}
                      </p>
                    </div>

                    <div className="text-left sm:text-right">
                      <p className="font-semibold text-cyan-300">{formatCurrency(log.cost)}</p>
                      <p className="mt-1 text-xs text-zinc-500">{formatDate(log.date)}</p>
                      <p className="mt-1 text-xs text-teal-300 group-open:hidden">Abrir registo</p>
                    </div>
                  </summary>

                  <form action={updateMaintenanceLog} className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    <input type="hidden" name="id" value={log.id} />

                    <select name="equipmentId" className={inputClass} defaultValue={log.equipmentId}>
                      {equipment.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>

                    <input name="title" className={inputClass} defaultValue={log.title} />

                    <select name="type" className={inputClass} defaultValue={log.type}>
                      <option value="INTERNAL">Interna</option>
                      <option value="EXTERNAL">Externa</option>
                    </select>

                    <select name="costCenter" className={inputClass} defaultValue={log.costCenter ?? ""}>
                      <option value="">Tipo de manutenção</option>
                      {maintenanceTypeOptions.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                    <input name="supplier" className={inputClass} defaultValue={log.supplier ?? ""} placeholder="Fornecedor" />
                    <input name="performedBy" className={inputClass} defaultValue={log.performedBy ?? ""} placeholder="Feito por" />
                    <input name="amount" className={inputClass} defaultValue={log.cost ? String(log.cost) : ""} placeholder="Custo" />
                    <input name="date" type="date" className={inputClass} defaultValue={dateInputValue(log.date)} />
                    <input name="nextDate" type="date" className={inputClass} defaultValue={dateInputValue(log.nextDate)} />

                    <textarea
                      name="description"
                      className={`${textareaClass} md:col-span-2 xl:col-span-3`}
                      defaultValue={log.description ?? ""}
                      placeholder="Descricao"
                    />

                    <textarea
                      name="notes"
                      className={`${textareaClass} md:col-span-2 xl:col-span-3`}
                      defaultValue={log.notes ?? ""}
                      placeholder="Notas"
                    />

                    <button className="inline-flex h-10 items-center justify-center rounded-lg border border-zinc-800 px-3 text-sm font-semibold text-zinc-100">
                      Editar servico
                    </button>
                  </form>

                  <form action={deleteMaintenanceLog} className="mt-2">
                    <input type="hidden" name="id" value={log.id} />
                    <button className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 text-xs font-semibold text-rose-200">
                      <Trash2 size={14} />
                      Eliminar servico
                    </button>
                  </form>
                </details>
              ))
            )}
          </div>
        </Panel>
      </section>
      ) : null}
    </AppShell>
  );
}
