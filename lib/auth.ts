import { isQualityRole } from "@/lib/quality-roles";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { getPrisma } from "@/lib/prisma";
import type { UserRole } from "@prisma/client";
import { coordinatorPathAllowed } from "@/lib/coordinator-access";
import { communicationRolePathAllowed, communicationPath, isCommunicationOnlyRole } from "@/lib/communication-tickets";
import { canAccessDepartments } from "@/lib/department-data";
import { isDepartmentPath } from "@/lib/departments";
import { personalBankPath } from "@/lib/time-bank";
import { canAccessEnvironmental, canManageEnvironmental, isEnvironmentalPath } from "@/lib/environmental-access";

const cookieName = "casa_sgq_session";
const sessionTtlMs = 1000 * 60 * 60 * 12;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | null) {
  if (!stored) return false;

  const [method, salt, hash] = stored.split(":");
  if (method !== "scrypt" || !salt || !hash) return false;

  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function createSession(userId: string) {
  const prisma = getPrisma();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionTtlMs);

  await prisma.session.create({
    data: {
      token,
      userId,
      expiresAt,
    },
  });

  const cookieStore = await cookies();
  cookieStore.set(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(cookieName)?.value;

  if (token) {
    const prisma = getPrisma();
    await prisma.session.deleteMany({ where: { token } });
  }

  cookieStore.delete(cookieName);
}

export async function getCurrentUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(cookieName)?.value;
  if (!token) return null;

  const prisma = getPrisma();
  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!session || session.expiresAt < new Date() || !session.user.active) {
    // Server Components can read cookies, but only actions/routes can change them.
    if (session) await prisma.session.deleteMany({ where: { token } });
    return null;
  }

  const currentPath = (await headers()).get("x-app-pathname");
  if (currentPath && isEnvironmentalPath(currentPath)) {
    if (!canAccessEnvironmental(session.user)) redirect("/funcionario");
    return session.user;
  }
  const departmentAccess = !!currentPath && isDepartmentPath(currentPath) && await canAccessDepartments(session.user);
  const personalBankAccess = currentPath === personalBankPath;
  if (isCommunicationOnlyRole(session.user.role) && !departmentAccess && !personalBankAccess) {
    const path = currentPath;
    if (!path || !communicationRolePathAllowed(path)) redirect(communicationPath);
  }
  if (session.user.productionCoordinator && !departmentAccess && !personalBankAccess) {
    const path = currentPath;
    if (!path || !coordinatorPathAllowed(path)) redirect("/funcionario");
  }
  return session.user;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/alterar-password");
  return user;
}

export async function requireEnvironmentalAccess() {
  const user = await requireUser();
  if (!canAccessEnvironmental(user)) redirect("/funcionario");
  return user;
}

export async function requireEnvironmentalManagement() {
  const user = await requireEnvironmentalAccess();
  if (!canManageEnvironmental(user)) redirect("/ambiental");
  return user;
}

const roleRank: Record<UserRole, number> = {
  BASIC: -1,
  COMMUNICATION: -1,
  TICKET: -1,
  VIEWER: 0,
  SGQ: 0,
  HSA: 0,
  USER: 1,
  MANAGER: 2,
  ADMIN: 3,
};

export async function requireRole(minRole: UserRole, scope?: "tickets") {
  const user = await requireUser();
  if ((user.productionCoordinator && scope !== "tickets") || roleRank[user.role] < roleRank[minRole]) {
    redirect("/");
  }
  return user;
}

export async function requireCanWrite(scope?: "tickets") {
  return requireRole("USER", scope);
}

export async function requireInventoryWrite() {
  const user = await requireUser();
  if (user.productionCoordinator) redirect("/funcionario");
  if (user.role !== "HSA" && roleRank[user.role] < roleRank.USER) redirect("/");
  return user;
}

export async function requireCanManage(scope?: "tickets") {
  return requireRole("MANAGER", scope);
}

export async function requireCanAdmin() {
  return requireRole("ADMIN");
}

export async function requireCanSgq() {
  const user = await requireUser();
  if (user.productionCoordinator) redirect("/funcionario");
  if (!["ADMIN", "MANAGER"].includes(user.role) && !isQualityRole(user.role)) {
    redirect("/");
  }
  return user;
}
