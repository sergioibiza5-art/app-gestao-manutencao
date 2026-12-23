import type { UserRole } from "@prisma/client";

export function canAccessEnvironmental(user: { role: UserRole; productionCoordinator: boolean; environmentalAccess: boolean }) {
  return user.role === "ADMIN" || user.role === "SGQ" || user.productionCoordinator || user.environmentalAccess;
}

export function canManageEnvironmental(user: Parameters<typeof canAccessEnvironmental>[0]) {
  return canAccessEnvironmental(user) && !user.productionCoordinator && ["ADMIN", "MANAGER", "SGQ", "HSA"].includes(user.role);
}

export function isEnvironmentalPath(path: string) {
  return path === "/ambiental" || path.startsWith("/ambiental/") || path.startsWith("/api/ambiental/");
}
