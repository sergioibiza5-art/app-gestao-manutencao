"use client";

import { useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { inputClass } from "@/app/components/ui";
import {
  gasCatalog,
  gasGwpSourceUrl,
  gasRegulationUrl,
  initialGasPreset,
  selectedGasPreset,
  type CircuitGasValues,
} from "@/lib/hsa-gas-catalog";

const empty: CircuitGasValues = {
  gas: "",
  annex: "UNKNOWN",
  gwp: "",
  gwpSource: "",
};
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm">
      <span className="text-zinc-400">{label}</span>
      {children}
    </label>
  );
}
function clearReview(form: HTMLFormElement | null) {
  const review = form?.elements.namedItem("confirmed");
  if (review instanceof HTMLInputElement) review.checked = false;
}
export function GasFields({ initial = empty }: { initial?: CircuitGasValues }) {
  const [selection, setSelection] = useState(() => initialGasPreset(initial));
  const [manual, setManual] = useState(initial);
  const preset = selectedGasPreset(selection);
  const isManual = selection === "MANUAL";
  const values = preset
    ? {
        gas: preset.gas,
        annex: preset.annex,
        gwp: String(preset.gwp),
        gwpSource: preset.source,
      }
    : isManual
      ? manual
      : empty;
  return (
    <div className="grid min-w-0 gap-3 md:col-span-2 md:grid-cols-2">
      <Field label="Gás / mistura">
        <select
          name="gasPreset"
          className={inputClass}
          value={selection}
          required
          onChange={(e) => {
            clearReview(e.currentTarget.form);
            if (e.target.value === "MANUAL") setManual(empty);
            setSelection(e.target.value);
          }}
        >
          <option value="" disabled>
            Selecionar gás
          </option>
          {gasCatalog.map((p) => (
            <option key={p.gas} value={p.gas}>
              {p.gas}
            </option>
          ))}
          <option value="MANUAL">Outro gás / introdução manual</option>
        </select>
      </Field>
      <Field label="Grupo regulamentar">
        <select
          className={inputClass}
          name={isManual ? "annex" : undefined}
          value={values.annex}
          disabled={!isManual}
          onChange={(e) => {
            clearReview(e.currentTarget.form);
            setManual({ ...manual, annex: e.target.value });
          }}
        >
          <option value="UNKNOWN">Por confirmar</option>
          <option value="I">Anexo I</option>
          <option value="II1">Anexo II, secção 1</option>
        </select>
        {!isManual && <input type="hidden" name="annex" value={values.annex} />}
      </Field>
      {isManual ? (
        <Field label="Designação do gás / mistura">
          <input
            className={inputClass}
            name="gas"
            value={manual.gas}
            required
            onChange={(e) => {
              clearReview(e.currentTarget.form);
              setManual({ ...empty, gas: e.target.value });
            }}
          />
        </Field>
      ) : (
        <input type="hidden" name="gas" value={values.gas} />
      )}
      <Field label="PAG / GWP">
        <input
          className={inputClass}
          name="gwp"
          type="number"
          min="0"
          step="0.0001"
          value={values.gwp}
          readOnly={!isManual}
          onChange={(e) => {
            clearReview(e.currentTarget.form);
            setManual({ ...manual, gwp: e.target.value });
          }}
        />
      </Field>
      <Field label="Fonte do PAG / rótulo / ficha técnica">
        <input
          className={inputClass}
          name="gwpSource"
          value={values.gwpSource}
          title={values.gwpSource}
          readOnly={!isManual}
          onChange={(e) => {
            clearReview(e.currentTarget.form);
            setManual({ ...manual, gwpSource: e.target.value });
          }}
        />
      </Field>
      {preset && (
        <div className="flex flex-wrap gap-4 text-sm md:col-span-2">
          <a
            className="inline-flex min-h-11 items-center gap-2 text-teal-200"
            href={gasGwpSourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} />
            Fonte do PAG
          </a>
          <a
            className="inline-flex min-h-11 items-center gap-2 text-teal-200"
            href={gasRegulationUrl}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} />
            Regulamento
          </a>
        </div>
      )}
    </div>
  );
}
