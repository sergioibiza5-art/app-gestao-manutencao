import type { MaintenanceTicketPriority, PrismaClient, UserRole } from "@prisma/client";

import { parseLisbonDateTimeInput } from "@/lib/lisbon-time";
import { readDb } from "@/lib/prisma";

const assignableRoles: UserRole[] = ["ADMIN", "MANAGER", "USER"];
const activeTaskStatuses = ["PENDING", "IN_PROGRESS"] as const;
const activeTicketStatuses = ["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED"] as const;
const activeWorkOrderStatuses = ["OPEN", "IN_PROGRESS", "PAUSED", "SUSPENDED"] as const;
const urgentPriorities: MaintenanceTicketPriority[] = ["HIGH", "CRITICAL"];

export type DailyPlanViewer = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

export function canViewTeamPlan(role: UserRole | string) {
  return role === "ADMIN" || role === "MANAGER";
}

export function lisbonDateValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function assignedTaskPlanHref(task: { id: string; dueDate: Date | null; nextDue: Date | null; startDate: Date; assignedToId: string | null }) {
  const date = lisbonDateValue(task.dueDate ?? task.nextDue ?? task.startDate).slice(0, 7);
  const query = new URLSearchParams({ periodo: "mes", date, ...(task.assignedToId ? { userId: task.assignedToId } : {}) });
  return `/plano?${query}#task-${encodeURIComponent(task.id)}`;
}

function normalizeDateValue(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < "2000" || value.slice(0, 4) > "9998" || Number.isNaN(new Date(`${value}T12:00:00Z`).getTime()) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) {
    return lisbonDateValue();
  }

  return value;
}

function addDaysToDateValue(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));

  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function dailyPlanRange(value?: string | null, period: "day" | "month" = "day") {
  const normalized = normalizeDateValue(period === "month" && value?.match(/^\d{4}-\d{2}$/) ? `${value}-01` : value);
  const dateValue = period === "month" ? `${normalized.slice(0, 7)}-01` : normalized;
  const [year, month] = dateValue.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const nextDateValue = period === "month" ? nextMonth : addDaysToDateValue(dateValue, 1);
  const start = parseLisbonDateTimeInput(`${dateValue}T00:00`) ?? new Date(`${dateValue}T00:00:00`);
  const nextStart = parseLisbonDateTimeInput(`${nextDateValue}T00:00`) ?? new Date(`${nextDateValue}T00:00:00`);
  const end = new Date(nextStart.getTime() - 1);

  const dateLabel = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", ...(period === "month" ? { month: "long", year: "numeric" } : { day: "2-digit", month: "short", year: "numeric" }) }).format(start);
  return { dateValue, start, end, period, dateLabel };
}

function priorityRank(priority: MaintenanceTicketPriority) {
  const ranks: Record<MaintenanceTicketPriority, number> = {
    LOW: 0,
    NORMAL: 1,
    HIGH: 2,
    CRITICAL: 3,
  };

  return ranks[priority] ?? 0;
}

function byDate(left: Date | null | undefined, right: Date | null | undefined) {
  return (left?.getTime() ?? Number.MAX_SAFE_INTEGER) - (right?.getTime() ?? Number.MAX_SAFE_INTEGER);
}

function planHref(path: string) {
  return path;
}

export async function buildDailyPlanData(
  prisma: PrismaClient,
  viewer: DailyPlanViewer,
  filters: { date?: string; userId?: string; period?: "day" | "month" } = {},
) {
  const { dateValue, dateLabel, start, end, period } = dailyPlanRange(filters.date, filters.period);
  const lateBefore = period === "month" ? dailyPlanRange().start : start;
  const teamViewAllowed = canViewTeamPlan(viewer.role);
  const selectedUserId = teamViewAllowed
    ? filters.userId && filters.userId !== "ALL"
      ? filters.userId
      : null
    : viewer.id;

  const users = teamViewAllowed
    ? await prisma.user.findMany({
        where: { active: true, role: { in: assignableRoles } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];

  const selectedUser = selectedUserId
    ? users.find((user) => user.id === selectedUserId) ?? (selectedUserId === viewer.id ? viewer : null)
    : null;

  const [tasks, schedules, tickets, urgentTickets, triageTickets] = await Promise.all([
    prisma.task.findMany({
      where: {
        status: { in: [...activeTaskStatuses] },
        OR: [{ dueDate: { lte: end } }, { dueDate: null, nextDue: { lte: end } },
          ...(period === "month" ? [{ dueDate: null, nextDue: null, startDate: { lte: end } }] : [])],
        ...(selectedUserId ? { assignedToId: selectedUserId } : {}),
      },
      orderBy: [{ dueDate: "asc" }, { nextDue: "asc" }],
      include: { equipment: true, assignedTo: true },
    }),
    prisma.maintenanceSchedule.findMany({
      where: {
        status: "SCHEDULED",
        scheduledAt: { lte: end },
        equipment: { status: { notIn: ["INACTIVE", "DISCARDED"] } },
        OR: [
          { workOrder: { is: null } },
          { workOrder: { is: { status: { in: [...activeWorkOrderStatuses] } } } },
        ],
        ...(selectedUserId ? { assignedToId: selectedUserId } : {}),
      },
      orderBy: { scheduledAt: "asc" },
      include: { equipment: true, assignedTo: true, workOrder: true },
    }),
    prisma.maintenanceTicket.findMany({
      where: {
        status: { in: [...activeTicketStatuses] },
        ...(selectedUserId ? { assignedToId: selectedUserId } : { assignedToId: { not: null } }),
      },
      orderBy: { openedAt: "asc" },
      include: { equipment: true, assignedTo: true, openedBy: true },
    }),
    prisma.maintenanceTicket.findMany({
      where: {
        status: { in: [...activeTicketStatuses] },
        priority: { in: urgentPriorities },
        ...(selectedUserId ? { assignedToId: selectedUserId } : {}),
      },
      orderBy: { openedAt: "asc" },
      include: { equipment: true, assignedTo: true, openedBy: true },
    }),
    teamViewAllowed
      ? prisma.maintenanceTicket.findMany({
          where: {
            status: { in: [...activeTicketStatuses] },
            assignedToId: null,
          },
          orderBy: { openedAt: "asc" },
          include: { equipment: true, openedBy: true },
        })
      : Promise.resolve([]),
  ]);

  const sortedTickets = [...tickets].sort((left, right) => {
    const priorityDiff = priorityRank(right.priority) - priorityRank(left.priority);
    return priorityDiff || left.openedAt.getTime() - right.openedAt.getTime();
  });
  const sortedUrgentTickets = [...urgentTickets].sort((left, right) => {
    const priorityDiff = priorityRank(right.priority) - priorityRank(left.priority);
    return priorityDiff || left.openedAt.getTime() - right.openedAt.getTime();
  });
  const sortedTasks = [...tasks].sort((left, right) => byDate(left.dueDate ?? left.nextDue, right.dueDate ?? right.nextDue));

  return {
    dateValue,
    period,
    dateLabel,
    start,
    end,
    users,
    selectedUserId,
    selectedUser,
    isTeamView: teamViewAllowed && !selectedUserId,
    canViewTeam: teamViewAllowed,
    tasks: sortedTasks.map((task) => ({
      id: task.id,
      title: task.title,
      description: task.description,
      status: task.status,
      dueDate: task.dueDate,
      nextDue: task.nextDue,
      dueTime: task.dueTime,
      equipment: task.equipment ? { name: task.equipment.name } : null,
      assignedTo: task.assignedTo ? { name: task.assignedTo.name } : null,
      href: planHref(`/tarefas?taskId=${task.id}#task-${task.id}`),
      isLate: Boolean((task.dueDate ?? task.nextDue) && (task.dueDate ?? task.nextDue)! < lateBefore),
    })),
    schedules: schedules.map((schedule) => ({
      id: schedule.id,
      title: schedule.title,
      status: schedule.status,
      scheduledAt: schedule.scheduledAt,
      frequency: schedule.frequency,
      equipment: { name: schedule.equipment.name },
      assignedTo: schedule.assignedTo ? { name: schedule.assignedTo.name } : null,
      workOrder: schedule.workOrder ? { status: schedule.workOrder.status } : null,
      href: planHref(`/manutencao/${schedule.id}`),
      isLate: schedule.scheduledAt < lateBefore,
    })),
    tickets: sortedTickets.map((ticket) => ({
      id: ticket.id,
      number: ticket.number,
      title: ticket.title,
      status: ticket.status,
      priority: ticket.priority,
      openedAt: ticket.openedAt,
      equipment: { name: ticket.equipment.name },
      assignedTo: ticket.assignedTo ? { name: ticket.assignedTo.name } : null,
      openedBy: ticket.openedBy ? { name: ticket.openedBy.name } : null,
      href: planHref(`/tickets?ticketId=${ticket.id}#ticket-${ticket.id}`),
    })),
    urgentTickets: sortedUrgentTickets.map((ticket) => ({
      id: ticket.id,
      number: ticket.number,
      title: ticket.title,
      status: ticket.status,
      priority: ticket.priority,
      openedAt: ticket.openedAt,
      equipment: { name: ticket.equipment.name },
      assignedTo: ticket.assignedTo ? { name: ticket.assignedTo.name } : null,
      openedBy: ticket.openedBy ? { name: ticket.openedBy.name } : null,
      href: planHref(`/tickets?ticketId=${ticket.id}#ticket-${ticket.id}`),
    })),
    triageTickets: triageTickets.map((ticket) => ({
      id: ticket.id,
      number: ticket.number,
      title: ticket.title,
      status: ticket.status,
      priority: ticket.priority,
      openedAt: ticket.openedAt,
      equipment: { name: ticket.equipment.name },
      openedBy: ticket.openedBy ? { name: ticket.openedBy.name } : null,
      href: planHref(`/tickets?ticketId=${ticket.id}#ticket-${ticket.id}`),
    })),
  };
}

export function dailyPlanCount(plan: Awaited<ReturnType<typeof buildDailyPlanData>>) {
  return plan.tasks.length + plan.schedules.length + plan.tickets.length + plan.triageTickets.length;
}

export async function getDailyPlanData(viewer: DailyPlanViewer, filters: { date?: string; userId?: string; period?: "day" | "month" } = {}) {
  const range = dailyPlanRange(filters.date, filters.period);

  return readDb(
    (prisma) => buildDailyPlanData(prisma, viewer, filters),
    {
      dateValue: range.dateValue,
      period: range.period,
      dateLabel: range.dateLabel,
      start: range.start,
      end: range.end,
      users: [],
      selectedUserId: canViewTeamPlan(viewer.role) ? filters.userId ?? null : viewer.id,
      selectedUser: null,
      isTeamView: canViewTeamPlan(viewer.role) && (!filters.userId || filters.userId === "ALL"),
      canViewTeam: canViewTeamPlan(viewer.role),
      tasks: [],
      schedules: [],
      tickets: [],
      urgentTickets: [],
      triageTickets: [],
    },
  );
}
