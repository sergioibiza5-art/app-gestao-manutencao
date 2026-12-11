import { redirect } from "next/navigation";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { canAdminDepartments } from "@/lib/departments";
import { canAccessDepartments, departmentMemberSelect, getDepartments } from "@/lib/department-data";
import { getPrisma } from "@/lib/prisma";
import { AppShell } from "@/app/components/app-shell";
import { inputClass } from "@/app/components/ui";
import { DepartmentForm, DepartmentMembers } from "./forms";

export const dynamic = "force-dynamic";
export default async function DepartmentsPage() {
  const user = await requireUser();
  if (!await canAccessDepartments(user)) redirect("/funcionario");
  const admin = canAdminDepartments(user), departments = await getDepartments(user);
  const people = admin ? await getPrisma().user.findMany({ select: departmentMemberSelect, orderBy: [{ name: "asc" }, { id: "asc" }] }) : [];
  return <AppShell activeHref="/departamentos">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4"><h1 className="flex items-center gap-3 text-2xl font-semibold"><Building2 size={24} className="shrink-0 text-teal-700" />Departamentos</h1><Link className="inline-flex min-h-11 items-center rounded-lg border border-zinc-700 px-3 text-sm font-medium text-teal-700" href="/departamentos/horas">Banco de horas da equipa</Link></header>
    {admin && <details className="border-b border-zinc-800 pb-4"><summary className="min-h-11 cursor-pointer py-3 font-semibold text-teal-700">Novo departamento</summary><div className="max-w-2xl py-3"><DepartmentForm label="Criar departamento"><input type="hidden" name="command" value="department" /><label className="grid gap-1 text-sm"><span>Nome do departamento</span><input name="name" required maxLength={120} className={inputClass} /></label><label className="grid gap-1 text-sm"><span>Responsável do novo departamento</span><select name="responsibleId" className={inputClass}><option value="">Por designar</option>{people.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></DepartmentForm></div></details>}
    <section className="space-y-5"><h2 className="text-lg font-semibold">{admin ? "Departamentos e responsáveis" : "Os meus departamentos"}</h2>
      {!departments.length && <p className="py-4 text-sm text-zinc-500">Sem departamentos criados.</p>}
      {departments.map(d => <section key={`${d.id}:${d.updatedAt.toISOString()}`} className="space-y-3 border-b border-zinc-800 pb-5"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="break-words text-lg font-semibold">{d.name}</h3><p className="mt-1 text-sm text-zinc-500">Responsável: {d.responsible?.name || "Por designar"}{d.responsible && !d.responsible.active && " · Inativo"}</p></div><span className="text-sm text-zinc-500">{d.members.length} colaborador(es)</span></div>
        {admin && <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-teal-700">Editar departamento</summary><div className="max-w-2xl py-3"><DepartmentForm revision={d.updatedAt.toISOString()}><input type="hidden" name="command" value="department" /><input type="hidden" name="id" value={d.id} /><label className="grid gap-1 text-sm"><span>Nome</span><input name="name" required maxLength={120} defaultValue={d.name} className={inputClass} /></label><label className="grid gap-1 text-sm"><span>Responsável</span><select name="responsibleId" defaultValue={d.responsibleId || ""} className={inputClass}><option value="">Por designar</option>{people.filter(p => p.active || p.id === d.responsibleId).map(p => <option key={p.id} value={p.id}>{p.name}{!p.active && " · Inativo"}</option>)}</select></label></DepartmentForm></div></details>}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-zinc-800 text-zinc-500"><th className="py-2 pr-3">Colaborador</th><th className="py-2 pr-3">N.º iTIME</th><th className="py-2">Estado</th></tr></thead><tbody>{d.members.map(m => <tr key={m.id} className="border-b border-zinc-800/50"><td className="py-3 pr-3">{m.name}</td><td className="py-3 pr-3">{m.attendanceCode || "Por preencher"}</td><td className="py-3">{m.active ? "Ativo" : "Inativo"}</td></tr>)}</tbody></table></div>
        {!d.members.length && <p className="text-sm text-zinc-500">Sem colaboradores atribuídos.</p>}
      </section>)}
    </section>
    {admin && <DepartmentMembers members={people.map(({ updatedAt, ...person }) => ({ ...person, revision: updatedAt.toISOString() }))} departments={departments.map(d => ({ id: d.id, name: d.name }))} />}
  </AppShell>;
}
