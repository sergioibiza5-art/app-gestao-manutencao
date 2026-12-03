import Link from "next/link";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import {
  hsaSheetNames,
  reportKinds,
  type HsaMapping,
} from "@/lib/hsa-workbook";
import { formatDate } from "@/lib/format";
import { inputClass } from "@/app/components/ui";
import {
  Check,
  Feedback,
  Field,
  HsaShell,
  Input,
  Submit,
  secondary,
} from "../ui";
import { generateHsaReport, uploadHsaTemplate } from "./actions";
import { MappingEditor } from "./mapping-editor";
export const dynamic = "force-dynamic";
export default async function HsaDocuments({
  searchParams,
}: {
  searchParams?: Promise<{
    modelo?: string;
    relatorio?: string;
    error?: string;
  }>;
}) {
  await requireHsa();
  const p = await searchParams,
    db = getPrisma();
  const [templates, reports, model, report] = await Promise.all([
    db.hsaTemplate.findMany({
      select: {
        id: true,
        name: true,
        version: true,
        kind: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    db.hsaReport.findMany({
      select: {
        id: true,
        kind: true,
        year: true,
        status: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    p?.modelo ? db.hsaTemplate.findUnique({ where: { id: p.modelo } }) : null,
    p?.relatorio
      ? db.hsaReport.findUnique({
          where: { id: p.relatorio },
          select: {
            id: true,
            missing: true,
            kind: true,
            year: true,
            status: true,
          },
        })
      : null,
  ]);
  return (
    <HsaShell title="Documentos HSA">
      <Feedback error={p?.error} />
      <details
        className="border-b border-zinc-800 pb-4"
        open={!templates.length}
      >
        <summary className="cursor-pointer py-2 font-semibold">
          Adicionar modelo base
        </summary>
        <form
          action={uploadHsaTemplate}
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        >
          <Input label="Nome do modelo" name="name" required />
          <Input label="Versão" name="version" required />
          <Field label="Documento">
            <select className={inputClass} name="kind">
              {Object.entries(reportKinds).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Modelo Excel (até 4 MB)">
            <input type="file" name="file" accept=".xlsx" required />
          </Field>
          <Submit>
            <Upload size={16} />
            Guardar modelo
          </Submit>
        </form>
      </details>
      {report && (
        <section className="space-y-3 border-l-2 border-amber-300 pl-4">
          <h2 className="font-semibold">
            Documento gerado · {report.year} ·{" "}
            {report.status === "DRAFT" ? "Rascunho" : "Pronto para revisão HSA"}
          </h2>
          <a
            href={`/api/hsa/ficheiros?report=${report.id}`}
            className={secondary}
          >
            <Download size={16} />
            Descarregar Excel
          </a>
          <details>
            <summary className="cursor-pointer py-2">
              Dados por validar (
              {Array.isArray(report.missing) ? report.missing.length : 0})
            </summary>
            <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-400">
              {Array.isArray(report.missing) &&
                report.missing.map((s, i) => <li key={i}>{String(s)}</li>)}
            </ul>
          </details>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Modelos</h2>
        {!templates.length && (
          <p className="text-zinc-400">Sem modelos carregados.</p>
        )}
        {templates.map((t) => (
          <div
            key={t.id}
            className="flex flex-wrap justify-between gap-3 border-b border-zinc-800 py-3"
          >
            <div>
              <p>
                {t.name} · {t.version}
              </p>
              <p className="text-sm text-zinc-400">
                {reportKinds[t.kind as keyof typeof reportKinds]} ·{" "}
                {formatDate(t.createdAt)}
              </p>
            </div>
            <Link href={`/hsa/documentos?modelo=${t.id}`} className={secondary}>
              Configurar / gerar
            </Link>
          </div>
        ))}
      </section>
      {model && (
        <section className="space-y-5">
          <header className="flex flex-wrap justify-between gap-3">
            <h2 className="text-xl font-semibold">
              {model.name} · {model.version}
            </h2>
            <a
              className={secondary}
              href={`/api/hsa/ficheiros?template=${model.id}`}
            >
              <Download size={16} />
              Modelo base
            </a>
          </header>
          <details>
            <summary className="cursor-pointer py-3 font-semibold">
              Campos e células do modelo
            </summary>
            <MappingEditor
              templateId={model.id}
              initial={model.mappings as HsaMapping[]}
              sheets={hsaSheetNames(model.content)}
              version={model.version}
            />
          </details>
          <form
            action={generateHsaReport}
            className="flex flex-wrap items-end gap-4"
          >
            <input type="hidden" name="templateId" value={model.id} />
            <Input
              label="Ano"
              name="year"
              type="number"
              value={new Date().getFullYear()}
              required
            />
            <Check
              label="Conferi os campos e a cobertura deste modelo"
              name="coverage"
            />
            <Submit>
              <FileSpreadsheet size={16} />
              Gerar {reportKinds[model.kind as keyof typeof reportKinds]}
            </Submit>
          </form>
        </section>
      )}
      <section>
        <h2 className="mb-3 text-lg font-semibold">Histórico de documentos</h2>
        {reports.map((r) => (
          <div
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 py-3"
          >
            <p className="text-sm">
              {reportKinds[r.kind as keyof typeof reportKinds]} · {r.year} ·{" "}
              {formatDate(r.createdAt)} ·{" "}
              {r.status === "DRAFT" ? "Rascunho" : "Pronto para revisão HSA"}
            </p>
            <Link
              className={secondary}
              href={`/hsa/documentos?relatorio=${r.id}`}
            >
              Abrir
            </Link>
          </div>
        ))}
      </section>
    </HsaShell>
  );
}
