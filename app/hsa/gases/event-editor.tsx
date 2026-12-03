import type { HsaGasEvent, Prisma } from "@prisma/client";
import { Pencil } from "lucide-react";
import { Field, Input, Submit } from "../ui";
import { inputClass, textareaClass } from "@/app/components/ui";
import { PreservingHsaForm } from "../preserving-form";
import { editGasEvent } from "../actions";
import { gasEventDateInput, gasEventRevision } from "@/lib/hsa-gas-history";
import { eventKinds, recoveryUses } from "@/lib/hsa-fgas";

export function GasEventEditor({
  event: e,
  equipmentId,
}: {
  event: HsaGasEvent;
  equipmentId: string;
}) {
  return (
    <details className="mt-3" data-testid={`edit-event-${e.id}`}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-teal-200">
        <Pencil size={15} />
        Editar intervenção
      </summary>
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
        <input type="hidden" name="kind" value={e.kind} />
        <p className="md:col-span-2">
          {eventKinds[e.kind as keyof typeof eventKinds]}
        </p>
        <Input
          label="Data e hora"
          name="occurredAt"
          type="datetime-local"
          step="1"
          value={gasEventDateInput(e.occurredAt)}
          required
        />
        <Field label="Resultado da pesquisa / teste">
          <select name="result" className={inputClass} defaultValue={e.result}>
            <option value="">Não aplicável</option>
            <option value="PASS">Conforme / sem fuga</option>
            <option value="FAIL">Não conforme / fuga</option>
          </select>
        </Field>
        <Input
          label="Gás perdido (kg, se conhecido)"
          name="lostKg"
          type="number"
          step="0.000001"
          value={e.lostKg?.toString()}
        />
        <Field label="Como foi determinada a perda">
          <select
            name="lossMethod"
            className={inputClass}
            defaultValue={e.lossMethod}
          >
            <option value="UNKNOWN">Desconhecida</option>
            <option value="MEASURED">Medida</option>
            <option value="ESTIMATED">Estimada</option>
          </select>
        </Field>
        <Input
          label="Gás recuperado antes/durante a intervenção (kg)"
          name="recoveredKg"
          type="number"
          step="0.000001"
          value={e.recoveredKg?.toString()}
        />
        <Field label="Destino do gás recuperado">
          <select
            name="recoveryUse"
            className={inputClass}
            defaultValue={e.recoveryUse}
          >
            <option value="">Não aplicável</option>
            {Object.entries(recoveryUses).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Input
          label="Gás carregado (kg)"
          name="chargedKg"
          type="number"
          step="0.000001"
          value={e.chargedKg?.toString()}
        />
        <Field label="Origem do gás carregado">
          <select
            name="gasOrigin"
            className={inputClass}
            defaultValue={e.gasOrigin}
          >
            <option value="NEW">Novo</option>
            <option value="RECYCLED">Reciclado</option>
            <option value="RECLAIMED">Valorizado</option>
          </select>
        </Field>
        <Input
          label="Instalação de reciclagem/valorização, endereço e certificado"
          name="recoveryPlant"
          value={e.recoveryPlant}
        />
        <Input
          label="Horas efetivas de funcionamento após reparação"
          name="operatingHours"
          type="number"
          step="0.001"
          value={e.operatingHours?.toString()}
        />
        {(
          [
            ["technician", "Técnico"],
            ["certificate", "Certificado do técnico"],
            ["company", "Empresa"],
            ["companyCertificate", "Certificado da empresa"],
            ["evidenceUrl", "Comprovativo / ficha de intervenção (HTTPS)"],
          ] as const
        ).map(([name, label]) => (
          <Input
            key={name}
            name={name}
            label={label}
            value={e[name]}
            type={name === "evidenceUrl" ? "url" : "text"}
            required={["technician", "certificate", "company"].includes(name)}
          />
        ))}
        <Field label="Fuga / trabalho realizado">
          <textarea
            className={textareaClass}
            name="description"
            defaultValue={e.description}
            required
          />
        </Field>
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
