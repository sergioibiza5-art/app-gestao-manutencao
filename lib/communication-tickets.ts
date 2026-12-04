export const communicationPath = "/imagem-comunicacao";

export const ticketStatuses = {
  OPEN: "Novo",
  TRIAGE: "Em análise",
  IN_PROGRESS: "Em curso",
  WAITING: "Aguarda informação",
  RESOLVED: "Resolvido",
  CLOSED: "Fechado",
  CANCELED: "Cancelado",
} as const;
export type CommunicationStatus = keyof typeof ticketStatuses;
export const ticketPriorities = { LOW: "Baixa", NORMAL: "Normal", HIGH: "Alta", CRITICAL: "Urgente" } as const;
export const ticketCategories = {
  DESIGN: "Imagem e design",
  INTERNAL: "Comunicação interna",
  EXTERNAL: "Comunicação externa",
  PRINT: "Impressão e sinalética",
  PHOTO_VIDEO: "Fotografia e vídeo",
  DIGITAL: "Conteúdos digitais",
  OTHER: "Outro",
} as const;
export const terminalStatuses: string[] = ["CLOSED", "CANCELED"];

export function isCommunicationOnlyRole(role: string | undefined) {
  return role === "COMMUNICATION" || role === "BASIC";
}

export function canManageCommunication(user: { role: string; productionCoordinator: boolean }) {
  return !user.productionCoordinator && ["ADMIN", "COMMUNICATION"].includes(user.role);
}
export function communicationRolePathAllowed(path: string) {
  return ["/", "/login", "/alterar-password", "/api/imagem-comunicacao/notificacoes"].includes(path) || path === communicationPath || path.startsWith(communicationPath + "/");
}
export function communicationNumber(number: number) {
  return `IC-${String(number).padStart(5, "0")}`;
}
export function ticketStatusTone(status: string) {
  if (["RESOLVED", "CLOSED"].includes(status)) return "border-emerald-300/30 bg-emerald-300/10 text-emerald-200";
  if (status === "WAITING") return "border-amber-300/30 bg-amber-300/10 text-amber-200";
  if (status === "CANCELED") return "border-zinc-700 bg-zinc-900 text-zinc-500";
  return "border-sky-300/30 bg-sky-300/10 text-sky-200";
}
export function requesterTicketTransition(from: string, to: string) {
  return (from === "OPEN" && to === "CANCELED") ||
    (from === "RESOLVED" && to === "CLOSED") ||
    (["RESOLVED", "CLOSED"].includes(from) && to === "OPEN");
}

export function managerTicketTransition(from: string, to: string) {
  if (from === to) return true;
  const allowed: Record<string, string[]> = {
    OPEN: ["TRIAGE", "IN_PROGRESS", "WAITING", "RESOLVED", "CANCELED"],
    TRIAGE: ["OPEN", "IN_PROGRESS", "WAITING", "RESOLVED", "CANCELED"],
    IN_PROGRESS: ["TRIAGE", "WAITING", "RESOLVED", "CANCELED"],
    WAITING: ["TRIAGE", "IN_PROGRESS", "RESOLVED", "CANCELED"],
    RESOLVED: ["OPEN", "CLOSED"], CLOSED: ["OPEN"], CANCELED: ["OPEN"],
  };
  return allowed[from]?.includes(to) ?? false;
}

export type CommunicationFormState = { error?: string; success?: boolean; href?: string };
