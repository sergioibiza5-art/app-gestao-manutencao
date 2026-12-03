"use client";
import { useState } from "react";
import { Plus, Trash2, Save } from "lucide-react";
import { datasets, type HsaMapping } from "@/lib/hsa-fields";
import { inputClass, buttonClass } from "@/app/components/ui";
import { saveHsaMappings } from "./actions";
export function MappingEditor({
  initial,
  sheets,
  templateId,
  version,
}: {
  initial: HsaMapping[];
  sheets: string[];
  templateId: string;
  version: string;
}) {
  const [rows, setRows] = useState(initial);
  const update = (i: number, patch: Partial<HsaMapping>) =>
    setRows(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));
  return (
    <form action={saveHsaMappings} className="space-y-3">
      <input type="hidden" name="templateId" value={templateId} />
      <input type="hidden" name="mappings" value={JSON.stringify(rows)} />
      <label className="grid max-w-sm gap-1 text-sm">
        Versão da configuração
        <input
          className={inputClass}
          name="version"
          defaultValue={version}
          required
        />
      </label>
      {rows.map((r, i) => (
        <div
          key={i}
          className="grid items-end gap-2 border-b border-zinc-800 pb-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.2fr_1.2fr_7rem_6rem_3rem]"
        >
          <label className="grid gap-1 text-sm">
            Dados
            <select
              className={inputClass}
              value={r.dataset}
              onChange={(e) =>
                update(i, {
                  dataset: e.target.value,
                  field: Object.keys(datasets[e.target.value])[0],
                })
              }
            >
              {Object.keys(datasets).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Campo
            <select
              className={inputClass}
              value={r.field}
              onChange={(e) => update(i, { field: e.target.value })}
            >
              {Object.entries(datasets[r.dataset]).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Folha
            <select
              className={inputClass}
              value={r.sheet}
              onChange={(e) => update(i, { sheet: e.target.value })}
            >
              {sheets.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Célula inicial
            <input
              className={inputClass}
              value={r.cell}
              onChange={(e) =>
                update(i, { cell: e.target.value.toUpperCase() })
              }
              required
              pattern="[A-Z]+[1-9][0-9]*"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Linhas
            <input
              className={inputClass}
              type="number"
              min="1"
              max="1000"
              value={r.rows}
              onChange={(e) => update(i, { rows: Number(e.target.value) })}
            />
          </label>
          <button
            className="grid size-11 place-items-center rounded border border-zinc-700"
            type="button"
            title="Remover campo"
            aria-label="Remover campo"
            onClick={() => setRows(rows.filter((_, j) => i !== j))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        <button
          className={buttonClass}
          type="button"
          onClick={() =>
            setRows([
              ...rows,
              {
                dataset: "CHEMICALS",
                field: "name",
                sheet: sheets[0],
                cell: "A1",
                rows: 100,
              },
            ])
          }
        >
          <Plus size={16} />
          Campo
        </button>
        <button className={buttonClass}>
          <Save size={16} />
          Guardar nova configuração
        </button>
      </div>
    </form>
  );
}
