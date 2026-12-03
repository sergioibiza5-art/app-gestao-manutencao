import type { HsaGasEvent, Prisma } from "@prisma/client";
import { Pencil } from "lucide-react";
import { Input, Submit } from "../ui";
import { GasEventFields } from "./event-fields";
import { PreservingHsaForm } from "../preserving-form";
import { editGasEvent } from "../actions";
import { gasEventDateInput, gasEventRevision } from "@/lib/hsa-gas-history";
import { recoveryUses, visitResults } from "@/lib/hsa-fgas";

export function GasEventEditor({
  event: e,
  equipmentId,
  alertLabel,
}: {
  event: HsaGasEvent;
  equipmentId: string;
  alertLabel?: string;
}) {
  const values = {
    kind: e.kind,
    occurredAt: gasEventDateInput(e.occurredAt),
    result: e.result,
    searchPerformed: e.searchPerformed,
    ...Object.fromEntries(
      (
        [
          "serviceReference",
          "lostKg",
          "lossMethod",
          "recoveredKg",
          "recoveryUse",
          "chargedKg",
          "gasOrigin",
          "chargedNewKg",
          "chargedRecycledKg",
          "chargedReclaimedKg",
          "recoveryPlant",
          "operatingHours",
          "technician",
          "certificate",
          "company",
          "companyCertificate",
          "evidenceUrl",
          "description",
        ] as const
      ).map((key) => [key, e[key]?.toString() || ""]),
    ),
  };
  return (
    <details className="mt-3" data-testid={`edit-event-${e.id}`}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-teal-200">
        <Pencil size={15} />
        Editar intervenção
      </summary>
      {alertLabel && (
        <p className="py-2 text-sm text-zinc-400">Sinalização: {alertLabel}</p>
      )}
      <PreservingHsaForm
        action={editGasEvent}
        resetOnSuccess={false}
        successMessage="Alterações guardadas."
        className="grid gap-3 md:grid-cols-2"
      >
        <input type="hidden" name="equipmentId" value={equipmentId} />
        <input type="hidden" name="circuitId" value={e.circuitId} />
        <input type="hidden" name="eventId" value={e.id} />
        <input type="hidden" name="revision" value={gasEventRevision(e)} />
        <GasEventFields initial={values} locked />
        <Input label="Motivo da correção" name="reason" required />
        <Submit>Guardar alterações</Submit>
      </PreservingHsaForm>
    </details>
  );
}

export function GasEventChanges({ data }: { data: Prisma.JsonValue }) {
  const object = (value: Prisma.JsonValue | undefined) =>
    value && typeof value === "object" && !Array.isArray(value) ? value : null;
  const snapshot = object(data),
    before = object(snapshot?.before),
    after = object(snapshot?.after);
  if (!before || !after) return null;
  const labels: Record<string, string> = {
    serviceReference: "Referência da ficha",
    searchPerformed: "Pesquisa realizada",
    chargedNewKg: "Gás novo carregado (kg)",
    chargedRecycledKg: "Gás reciclado carregado (kg)",
    chargedReclaimedKg: "Gás valorizado carregado (kg)",
    occurredAt: "Data e hora",
    result: "Resultado",
    description: "Trabalho realizado",
    lostKg: "Gás perdido (kg)",
    lossMethod: "Determinação da perda",
    recoveredKg: "Gás recuperado (kg)",
    chargedKg: "Gás carregado (kg)",
    gasOrigin: "Origem do gás",
    recoveryUse: "Destino do gás recuperado",
    recoveryPlant: "Instalação de recuperação",
    operatingHours: "Horas de funcionamento",
    technician: "Técnico",
    certificate: "Certificado do técnico",
    company: "Empresa",
    companyCertificate: "Certificado da empresa",
    evidenceUrl: "Comprovativo",
  };
  const format = (key: string, value: Prisma.JsonValue | undefined) => {
    if (value == null || value === "") return "Não registado";
    if (typeof value === "boolean") return value ? "Sim" : "Não";
    if (key === "result" && Object.hasOwn(visitResults, String(value)))
      return visitResults[String(value) as keyof typeof visitResults];
    if (key === "occurredAt")
      return gasEventDateInput(new Date(String(value))).replace("T", " ");
    if (key === "recoveryUse")
      return (
        recoveryUses[String(value) as keyof typeof recoveryUses] ||
        String(value)
      );
    return (
      (
        {
          PASS: "Conforme / sem fuga",
          FAIL: "Não conforme / fuga",
          UNKNOWN: "Desconhecida",
          MEASURED: "Medida",
          ESTIMATED: "Estimada",
          NEW: "Novo",
          RECYCLED: "Reciclado",
          RECLAIMED: "Valorizado",
        } as Record<string, string>
      )[String(value)] || String(value)
    );
  };
  return (
    <dl className="space-y-3">
      {Object.entries(labels)
        .filter(
          ([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
        )
        .map(([key, label]) => (
          <div key={key} className="grid gap-1 border-t border-zinc-800 pt-2">
            <dt className="font-medium">{label}</dt>
            <dd className="break-all text-zinc-400">
              Anterior: {format(key, before[key])}
            </dd>
            <dd className="break-all">Corrigido: {format(key, after[key])}</dd>
          </div>
        ))}
    </dl>
  );
}
