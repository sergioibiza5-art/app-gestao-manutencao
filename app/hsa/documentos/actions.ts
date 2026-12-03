"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import { hsaReportData } from "@/lib/hsa-reports";
import {
  reportKinds,
  inspectHsaTemplate,
  hsaSheetNames,
  validateMappings,
  generateHsaWorkbook,
} from "@/lib/hsa-workbook";
async function operation(f: FormData, fn: (actor: string) => Promise<string>) {
  const u = await requireHsa();
  let target: string;
  try {
    target = await fn(u.id);
  } catch (e) {
    const error =
      e instanceof Error && !e.name.startsWith("Prisma")
        ? e.message
        : "Não foi possível gerar/guardar o documento.";
    redirect(
      `/hsa/documentos?error=${encodeURIComponent(error.slice(0, 250))}`,
    );
  }
  revalidatePath("/hsa/documentos");
  redirect(target);
}
export async function uploadHsaTemplate(f: FormData) {
  await operation(f, async (actor) => {
    const file = f.get("file"),
      kind = String(f.get("kind"));
    if (
      !(file instanceof File) ||
      !file.name.toLowerCase().endsWith(".xlsx") ||
      !Object.hasOwn(reportKinds, kind)
    )
      throw new Error("Escolhe um modelo XLSX e tipo de documento.");
    if (file.size > 4_000_000) throw new Error("O modelo deve ter até 4 MB.");
    const content = new Uint8Array(await file.arrayBuffer()),
      mappings = inspectHsaTemplate(content, kind),
      name = String(f.get("name") || file.name).slice(0, 160),
      version = String(f.get("version") || "").trim();
    if (!version) throw new Error("Indica a versão do modelo.");
    const db = getPrisma();
    const model = await db.hsaTemplate.create({
      data: {
        kind,
        name,
        version,
        fileName: file.name.slice(0, 180),
        content,
        mappings,
        createdById: actor,
      },
    });
    await db.hsaAudit.create({
      data: {
        actorId: actor,
        entity: "template",
        entityId: model.id,
        action: "UPLOAD",
        data: { name, version, kind },
      },
    });
    return `/hsa/documentos?modelo=${model.id}`;
  });
}
export async function saveHsaMappings(f: FormData) {
  await operation(f, async (actor) => {
    const db = getPrisma(),
      id = String(f.get("templateId")),
      original = await db.hsaTemplate.findUnique({ where: { id } });
    if (!original) throw new Error("Modelo não encontrado.");
    const raw = JSON.parse(String(f.get("mappings"))),
      mappings = validateMappings(raw, hsaSheetNames(original.content));
    const version = String(f.get("version") || "").trim();
    if (!version) throw new Error("Indica a versão da configuração.");
    const next = await db.hsaTemplate.create({
      data: {
        kind: original.kind,
        name: original.name,
        version,
        fileName: original.fileName,
        content: original.content,
        mappings,
        createdById: actor,
      },
    });
    await db.hsaAudit.create({
      data: {
        actorId: actor,
        entity: "template",
        entityId: next.id,
        action: "CONFIGURE",
        data: { previousId: id, mappings },
      },
    });
    return `/hsa/documentos?modelo=${next.id}`;
  });
}
export async function generateHsaReport(f: FormData) {
  await operation(f, async (actor) => {
    const db = getPrisma(),
      template = await db.hsaTemplate.findUnique({
        where: { id: String(f.get("templateId")) },
      }),
      year = Number(f.get("year"));
    if (
      !template ||
      !Number.isInteger(year) ||
      year < 2020 ||
      year > new Date().getFullYear()
    )
      throw new Error("Modelo ou ano inválido.");
    const mappings = validateMappings(
        template.mappings,
        hsaSheetNames(template.content),
      ),
      { data, missing } = await hsaReportData(template.kind, year);
    if (f.get("coverage") !== "on")
      throw new Error("Confirma a cobertura dos campos do modelo.");
    for (const k of template.kind === "MATRIX"
      ? ["CHEMICALS", "WATER", "ELECTRICITY", "GASOLINE", "DIESEL"]
      : template.kind === "FGAS"
        ? ["GASES", "EVENTS"]
        : ["CHEMICALS"])
      if (!mappings.some((m) => m.dataset === k))
        missing.push(`${k}: não existe mapeamento no modelo.`);
    const title = `${reportKinds[template.kind as keyof typeof reportKinds]} · ${year} · Modelo ${template.version}`;
    const content = generateHsaWorkbook(
        template.content,
        mappings,
        data,
        missing,
        title,
      ),
      fileName = `HSA-${template.kind}-${year}-${Date.now()}.xlsx`;
    const report = await db.hsaReport.create({
      data: {
        templateId: template.id,
        kind: template.kind,
        year,
        status: missing.length ? "DRAFT" : "REVIEW",
        missing,
        snapshot: JSON.parse(
          JSON.stringify({ data, model: template.version, mappings }),
        ),
        fileName,
        content,
        createdById: actor,
      },
    });
    return `/hsa/documentos?relatorio=${report.id}`;
  });
}
