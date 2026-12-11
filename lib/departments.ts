export const departmentPath = "/departamentos";
export class DepartmentValidationError extends Error {}
export const isDepartmentPath = (path: string) => path === departmentPath || path.startsWith(departmentPath + "/");
export const canAdminDepartments = (user: { role: string; productionCoordinator: boolean }) => user.role === "ADMIN" && !user.productionCoordinator;
export const departmentNameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-PT");
export function attendanceCode(value: string) {
  const code = value.trim().toUpperCase();
  if (!code) return null;
  if (!/^[A-Z0-9._-]{1,40}$/.test(code)) throw new DepartmentValidationError("N.º iTIME: usa até 40 letras, números, pontos, traços ou sublinhados.");
  return code;
}
