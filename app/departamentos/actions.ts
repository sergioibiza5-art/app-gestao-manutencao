"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { attendanceCode, canAdminDepartments, departmentNameKey, DepartmentValidationError } from "@/lib/departments";

export type DepartmentResult = { error?: string; success?: boolean };
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
export async function saveDepartment(_previous: DepartmentResult, form: FormData): Promise<DepartmentResult> {
  const user = await requireUser();
  if (!canAdminDepartments(user)) return { error: "Só o administrador pode alterar departamentos e atribuições." };
  try {
    const command = text(form, "command");
    const result = await getPrisma().$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
      if (command === "department") {
        const id = text(form, "id"), name = text(form, "name").replace(/\s+/g, " ");
        const responsibleId = text(form, "responsibleId") || null;
        if (!name || name.length > 120) throw new DepartmentValidationError("Indica um nome de departamento com até 120 caracteres.");
        if (responsibleId && !await tx.user.findFirst({ where: { id: responsibleId, active: true }, select: { id: true } })) throw new DepartmentValidationError("Seleciona um responsável com conta ativa.");
        const data = { name, nameKey: departmentNameKey(name), responsibleId };
        if (id) {
          const current = await tx.department.findUnique({ where: { id }, select: { updatedAt: true } });
          if (!current || current.updatedAt.toISOString() !== text(form, "revision")) throw new DepartmentValidationError("O departamento foi alterado noutra janela. Atualiza a página antes de guardar.");
          await tx.department.update({ where: { id }, data });
        } else await tx.department.create({ data });
      } else if (command === "member") {
        const id = text(form, "id"), departmentId = text(form, "departmentId") || null;
        const current = await tx.user.findUnique({ where: { id }, select: { updatedAt: true } });
        if (!current || current.updatedAt.toISOString() !== text(form, "revision")) throw new DepartmentValidationError("O colaborador foi alterado noutra janela. Atualiza a página antes de guardar.");
        if (departmentId && !await tx.department.findUnique({ where: { id: departmentId }, select: { id: true } })) throw new DepartmentValidationError("Departamento indisponível.");
        await tx.user.update({ where: { id }, data: { departmentId, attendanceCode: attendanceCode(text(form, "attendanceCode")) } });
      } else throw new DepartmentValidationError("Operação indisponível.");
      return { success: true };
    });
    revalidatePath("/departamentos");
    return result;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { error: "Já existe esse departamento ou número iTIME. Cada número só pode pertencer a uma pessoa." };
    console.error("Departamentos:", error instanceof Error ? error.message : "Erro ao guardar");
    return { error: error instanceof DepartmentValidationError ? error.message : "Não foi possível guardar. Os dados preenchidos foram mantidos." };
  }
}
