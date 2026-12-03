"use client";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { inputClass, textareaClass } from "@/app/components/ui";
import { eventKinds, visitResults, recoveryUses } from "@/lib/hsa-fgas";

export type GasEventFormValues = {
  kind: string;
  occurredAt: string;
  result?: string;
  alertId?: string | null;
  searchPerformed?: boolean;
} & Partial<
  Record<
    | "serviceReference"
    | "lostKg"
    | "lossMethod"
    | "recoveredKg"
    | "recoveryUse"
    | "chargedKg"
    | "gasOrigin"
    | "chargedNewKg"
    | "chargedRecycledKg"
    | "chargedReclaimedKg"
    | "recoveryPlant"
    | "operatingHours"
    | "technician"
    | "certificate"
    | "company"
    | "companyCertificate"
    | "evidenceUrl"
    | "description",
    string
  >
>;
type Option = { id: string; label: string };
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm">
      <span className="text-zinc-400">{label}</span>
      {children}
    </label>
  );
}
export function GasEventFields({
  initial,
  incidents = [],
  alerts = [],
  locked = false,
}: {
  initial: GasEventFormValues;
  incidents?: Option[];
  alerts?: Option[];
  locked?: boolean;
}) {
  const [kind, setKind] = useState(initial.kind);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const form = root.current?.closest("form");
    const reset = () => setKind(initial.kind);
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [initial.kind]);
  const visit = kind === "VISIT";
  const input = (
    name: Exclude<keyof GasEventFormValues, "searchPerformed" | "alertId">,
    label: string,
    type = "text",
    required = false,
    step?: string,
  ) => (
    <Field label={label}>
      <input
        className={inputClass}
        name={name}
        type={type}
        required={required}
        min={type === "number" ? 0 : undefined}
        step={step}
        defaultValue={String(initial[name] || "")}
      />
    </Field>
  );
  const select = (
    name: "lossMethod" | "recoveryUse" | "gasOrigin",
    label: string,
    options: Record<string, string>,
    fallback = "",
  ) => (
    <Field label={label}>
      <select
        name={name}
        className={inputClass}
        defaultValue={initial[name] || fallback}
      >
        {Object.entries(options).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <div ref={root} className="grid min-w-0 gap-3 md:col-span-2 md:grid-cols-2">
      {locked ? (
        <>
          <input type="hidden" name="kind" value={kind} />
          <p className="md:col-span-2">
            {eventKinds[kind as keyof typeof eventKinds]}
          </p>
        </>
      ) : (
        <Field label="Intervenção">
          <select
            name="kind"
            className={inputClass}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {Object.entries(eventKinds).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      )}
      {input(
        "occurredAt",
        visit ? "Data e hora / conclusão da reparação" : "Data e hora",
        "datetime-local",
        true,
        locked ? "1" : undefined,
      )}
      {visit && (
        <>
          {!locked && (
            <Field label="Sinalização associada (opcional)">
              <select
                name="alertId"
                className={inputClass}
                defaultValue={initial.alertId || ""}
              >
                <option value="">
                  Sem sinalização anterior / registo histórico
                </option>
                {alerts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Resultado da visita">
            <select
              key={kind}
              name="result"
              className={inputClass}
              defaultValue={initial.kind === kind ? initial.result || "" : ""}
            >
              <option value="">Selecionar resultado</option>
              {Object.entries(visitResults).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              className="size-5 accent-teal-300"
              name="searchPerformed"
              type="checkbox"
              defaultChecked={initial.searchPerformed}
            />
            Pesquisa / deteção de fugas realizada
          </label>
        </>
      )}
      {input("serviceReference", "Número / referência da ficha da empresa")}
      {!visit && (
        <>
          {!locked && ["REPAIR", "FOLLOWUP"].includes(kind) && (
            <Field label="Fuga associada (reparação / verificação)">
              <select className={inputClass} name="incidentId">
                <option value="">Selecionar fuga</option>
                {incidents.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Resultado da pesquisa / teste">
            <select
              key={kind}
              name="result"
              className={inputClass}
              defaultValue={initial.kind === kind ? initial.result || "" : ""}
            >
              <option value="">Não aplicável</option>
              <option value="PASS">Conforme / sem fuga</option>
              <option value="FAIL">Não conforme / fuga</option>
            </select>
          </Field>
        </>
      )}
      {input(
        "lostKg",
        "Gás perdido (kg, se conhecido)",
        "number",
        false,
        "0.000001",
      )}
      {select(
        "lossMethod",
        "Como foi determinada a perda",
        { UNKNOWN: "Desconhecida", MEASURED: "Medida", ESTIMATED: "Estimada" },
        "UNKNOWN",
      )}
      {input(
        "recoveredKg",
        "Gás recuperado antes/durante a intervenção (kg)",
        "number",
        false,
        "0.000001",
      )}
      {select("recoveryUse", "Destino do gás recuperado", {
        "": "Não aplicável",
        ...recoveryUses,
      })}
      {visit ? (
        <>
          {input(
            "chargedNewKg",
            "Gás novo carregado (kg)",
            "number",
            false,
            "0.000001",
          )}
          {input(
            "chargedRecycledKg",
            "Gás reciclado / recuperado carregado (kg)",
            "number",
            false,
            "0.000001",
          )}
          {input(
            "chargedReclaimedKg",
            "Gás valorizado carregado (kg)",
            "number",
            false,
            "0.000001",
          )}
        </>
      ) : (
        <>
          {input(
            "chargedKg",
            "Gás carregado (kg)",
            "number",
            false,
            "0.000001",
          )}
          {select(
            "gasOrigin",
            "Origem do gás carregado",
            { NEW: "Novo", RECYCLED: "Reciclado", RECLAIMED: "Valorizado" },
            "NEW",
          )}
        </>
      )}
      {input(
        "recoveryPlant",
        "Instalação de reciclagem/valorização, endereço e certificado",
      )}
      {kind === "FOLLOWUP" &&
        input(
          "operatingHours",
          "Horas efetivas de funcionamento após reparação",
          "number",
          false,
          "0.001",
        )}
      {input("technician", "Técnico", "text", true)}
      {input("certificate", "Certificado do técnico", "text", true)}
      {input("company", "Empresa", "text", true)}
      {input("companyCertificate", "Certificado da empresa")}
      {input(
        "evidenceUrl",
        "Comprovativo / ficha de intervenção (HTTPS)",
        "url",
      )}
      <Field label="Fuga / trabalho realizado">
        <textarea
          name="description"
          className={textareaClass}
          defaultValue={initial.description}
          required
        />
      </Field>
    </div>
  );
}
