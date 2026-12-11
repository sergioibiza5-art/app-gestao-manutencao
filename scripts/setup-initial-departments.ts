import { loadEnvConfig } from "@next/env";
import { getPrisma } from "@/lib/prisma";
import { departmentNameKey } from "@/lib/departments";

loadEnvConfig(process.cwd());
const assignments = [
  ["Compras", "Joana Beça"], ["Financeiro", "Andreia Rodrigues"],
  ["Manutenção", "Sérgio Cardoso"], ["Qualidade", "Diana Laranjeira"],
  ["Produção", "Mafalda Costa"], ["Logística", "João Escobar"],
  ["Esterilização", "Ana Esteves"],
] as const;
async function main() {
  const db = getPrisma(), apply = process.argv.includes("--apply");
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
      const users = await tx.user.findMany({ where: { active: true }, select: { id: true, name: true, departmentId: true, attendanceCode: true } });
      for (const [name, responsible] of assignments) {
        const matches = users.filter(u => departmentNameKey(u.name) === departmentNameKey(responsible));
        if (matches.length !== 1) throw new Error(`Responsável não identificado inequivocamente: ${responsible}`);
        const person = matches[0], key = departmentNameKey(name);
        let department = await tx.department.findUnique({ where: { nameKey: key } });
        if (department?.responsibleId && department.responsibleId !== person.id) throw new Error(`O responsável de ${name} já foi alterado. Não substituído.`);
        if (person.departmentId && person.departmentId !== department?.id) throw new Error(`${responsible} já pertence a outro departamento. Não alterado.`);
        if (responsible === "Sérgio Cardoso" && person.attendanceCode && person.attendanceCode !== "25") throw new Error("N.º iTIME de Sérgio já foi alterado. Não substituído.");
        if (apply) {
          department = department
            ? await tx.department.update({ where: { id: department.id }, data: { responsibleId: person.id } })
            : await tx.department.create({ data: { name, nameKey: key, responsibleId: person.id } });
          await tx.user.update({ where: { id: person.id }, data: { departmentId: department.id, ...(responsible === "Sérgio Cardoso" ? { attendanceCode: "25" } : {}) } });
        }
        console.log(`${apply ? "Guardado" : "Validado"}: ${name} - ${responsible}`);
      }
    });
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
