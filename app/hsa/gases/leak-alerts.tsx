import { MessageSquareWarning, Pencil } from "lucide-react";
import type { hsaLeakAlerts } from "@/lib/hsa-data";
import { gasEventRevision } from "@/lib/hsa-gas-history";
import { formatLisbonDateTimeInput } from "@/lib/lisbon-time";
import { Field, Input, Submit } from "../ui";
import { textareaClass } from "@/app/components/ui";
import { PreservingHsaForm } from "../preserving-form";
import { saveLeakAlert } from "../actions";

export function LeakAlerts({
  equipmentId,
  alerts,
}: {
  equipmentId: string;
  alerts: Awaited<ReturnType<typeof hsaLeakAlerts>>;
}) {
  const form = (alert?: (typeof alerts)[number]) => {
    const base = alert
      ? Object.fromEntries(
          Object.entries(alert).filter(
            ([key]) => !["equipment", "events"].includes(key),
          ),
        )
      : null;
    return (
      <PreservingHsaForm
        action={saveLeakAlert}
        resetOnSuccess={!alert}
        successMessage={
          alert ? "Sinalização corrigida." : "Suspeita registada."
        }
        className="grid gap-3 md:grid-cols-2"
      >
        <input type="hidden" name="equipmentId" value={equipmentId} />
        <input type="hidden" name="alertId" value={alert?.id || ""} />
        <input
          type="hidden"
          name="revision"
          value={base ? gasEventRevision(base) : ""}
        />
        <Input
          label="Data e hora da sinalização"
          name="reportedAt"
          type="datetime-local"
          value={formatLisbonDateTimeInput(alert?.reportedAt || new Date())}
          required
        />
        <Input
          label="Local / tubagem / zona observada"
          name="location"
          value={alert?.location}
          required
        />
        <Field label="O que foi observado">
          <textarea
            className={textareaClass}
            name="description"
            defaultValue={alert?.description}
            required
          />
        </Field>
        {alert && <Input label="Motivo da correção" name="reason" required />}
        <Submit>{alert ? "Guardar correção" : "Registar suspeita"}</Submit>
      </PreservingHsaForm>
    );
  };
  return (
    <section className="space-y-4 border-b border-zinc-800 pb-5">
      <details>
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-teal-200">
          <MessageSquareWarning size={17} />
          Sinalizar suspeita de fuga
        </summary>
        {form()}
      </details>
      {alerts.map((a) => (
        <div
          key={a.id}
          id={`alert-${a.id}`}
          className="min-w-0 scroll-mt-24 space-y-2 break-words border-l-2 border-amber-300 pl-3 text-sm"
        >
          <p className="font-semibold">
            {a.location} ·{" "}
            {a.status === "OPEN"
              ? "Por confirmar"
              : a.status === "NOT_CONFIRMED"
                ? "Fuga não confirmada"
                : "Fuga confirmada"}
          </p>
          <p>{a.description}</p>
          <p className="text-zinc-400">
            Comunicada por {a.reportedByName} ·{" "}
            {formatLisbonDateTimeInput(a.reportedAt).replace("T", " ")}
          </p>
          {a.events.map((e) => (
            <a
              key={e.id}
              href={`#${e.id}`}
              className="block min-h-11 py-3 text-teal-200"
            >
              Visita de{" "}
              {formatLisbonDateTimeInput(e.occurredAt).replace("T", " ")} ·{" "}
              {e.incident?.verifiedAt
                ? "Verificada após reparação"
                : e.incident?.repairedAt
                  ? "Reparada · aguarda verificação"
                  : a.status === "NOT_CONFIRMED"
                    ? "Não confirmada"
                    : "Por reparar"}
            </a>
          ))}
          {a.status === "OPEN" && (
            <details data-testid={`edit-alert-${a.id}`}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-teal-200">
                <Pencil size={14} />
                Editar sinalização
              </summary>
              {form(a)}
            </details>
          )}
        </div>
      ))}
    </section>
  );
}
