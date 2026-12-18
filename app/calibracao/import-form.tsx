"use client";

import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { buttonClass, inputClass } from "@/app/components/ui";
import { importCalibrations } from "./import-actions";

export function CalibrationImportForm() {
  const router = useRouter();
  const [state, action, pending] = useActionState<{ error?: string; success?: string }, FormData>(async (previous, formData) => {
    const file = formData.get("file");
    if (file instanceof File && file.size > 2_000_000) return { error: "O ficheiro não pode exceder 2 MB." };
    try {
      const result = await importCalibrations(previous, formData);
      if (result.success) router.refresh();
      return result;
    } catch { return { error: "A ligação falhou. Volta a selecionar o ficheiro e tenta novamente." }; }
  }, {});
  return <form action={action} className="mt-3 grid gap-3" aria-label="Importar calibrações">
    <input name="file" aria-label="Ficheiro de calibrações" type="file" required accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={inputClass} />
    <label className="flex min-h-11 items-center gap-3 text-sm"><input name="createMissing" type="checkbox" value="true" defaultChecked className="size-4 shrink-0" />Criar equipamentos em falta com o código e nome do ficheiro</label>
    <button disabled={pending} className={buttonClass}><Upload size={17} />{pending ? "A importar…" : "Importar calibrações"}</button>
    {state.error && <p role="alert" className="whitespace-pre-line text-sm text-rose-700">{state.error}</p>}
    {state.success && <p role="status" className="text-sm text-teal-700">{state.success}</p>}
  </form>;
}
