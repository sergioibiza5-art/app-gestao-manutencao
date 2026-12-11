import { getPrisma } from "@/lib/prisma";
import { canAdminDepartments } from "@/lib/departments";

export async function canAccessDepartments(user: { id: string; role: string; productionCoordinator: boolean }) {
  return canAdminDepartments(user) || (await getPrisma().department.count({ where: { responsibleId: user.id } })) > 0;
}

export const departmentMemberSelect = {
  id: true, name: true, username: true, active: true, departmentId: true, attendanceCode: true, updatedAt: true,
} as const;

export async function getDepartments(user: { id: string; role: string; productionCoordinator: boolean }) {
  return getPrisma().department.findMany({
    where: canAdminDepartments(user) ? {} : { responsibleId: user.id },
    select: { id: true, name: true, updatedAt: true, responsibleId: true, responsible: { select: { id: true, name: true, active: true } },
      members: { select: departmentMemberSelect, orderBy: [{ name: "asc" }, { id: "asc" }] } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
}
