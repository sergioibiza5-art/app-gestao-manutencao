import Link from "next/link";
import { notFound } from "next/navigation";
import { requireHsa } from "@/lib/hsa-auth";
import { getPrisma } from "@/lib/prisma";
import { hsaCircuits, hsaLeakAlerts } from "@/lib/hsa-data";
import {
  circuitCategories,
  eventKinds,
  visitResults,
  followupWindow,
} from "@/lib/hsa-fgas";
import { formatDate } from "@/lib/format";
import { formatLisbonDateTimeInput } from "@/lib/lisbon-time";
import { GasFields } from "../gas-fields";
import { PreservingHsaForm } from "../../preserving-form";
import { GasEventChanges, GasEventEditor } from "../event-editor";
import { GasEventFields } from "../event-fields";
import { LeakAlerts } from "../leak-alerts";
import { inputClass } from "@/app/components/ui";
import {
  Check,
  Feedback,
  Field,
  HsaShell,
  Input,
  Submit,
  secondary,
} from "../../ui";
import {
  recordGasEvent,
  saveCircuit,
  saveGasOpening,
  saveHsaEquipment,
} from "../../actions";
export const dynamic = "force-dynamic";
const dateValue = (d: Date) => formatLisbonDateTimeInput(d).slice(0, 10);
export default async function EquipmentGas({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string; saved?: string }>;
}) {
  await requireHsa();
  const { id } = await params,
    p = await searchParams;
  const equipment = await getPrisma().equipment.findUnique({
    where: { id },
    select: { id: true, name: true, code: true, hsaProfile: true },
  });
  if (!equipment) notFound();
  const circuits = (await hsaCircuits()).filter(
    (c) => c.profile.equipmentId === id,
  );
  const alerts = await hsaLeakAlerts(id);
  const audits = await getPrisma().hsaAudit.findMany({
    where: {
      entity: "gas-event",
      action: "UPDATE",
      entityId: { in: circuits.flatMap((c) => c.events.map((e) => e.id)) },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const actors = await getPrisma().user.findMany({
    where: { id: { in: [...new Set(audits.map((a) => a.actorId))] } },
    select: { id: true, name: true },
  });
  return (
    <HsaShell title={`${equipment.code || equipment.name} · Gases fluorados`}>
      <Feedback {...p} />
      <Link className={secondary} href={`/equipamentos/${id}`}>
        Ficha do equipamento
      </Link>
      <LeakAlerts equipmentId={id} alerts={alerts} />
      <form
        action={saveHsaEquipment}
        className="flex flex-wrap items-center gap-4 border-b border-zinc-800 pb-4"
      >
        <input type="hidden" name="equipmentId" value={id} />
        <Check
          label="Contém gases fluorados"
          name="containsGas"
          checked={!!equipment.hsaProfile?.containsGas}
        />
        <Submit>Guardar</Submit>
      </form>
      {equipment.hsaProfile?.containsGas && (
        <details className="border-b border-zinc-800 pb-4">
          <summary className="cursor-pointer py-3 font-semibold">
            Adicionar circuito independente
          </summary>
          <CircuitForm equipmentId={id} />
        </details>
      )}
      {circuits.map((c) => (
        <section
          key={c.id}
          id={c.id}
          className="space-y-4 border-b border-zinc-700 pb-7"
        >
          <header className="flex flex-wrap justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">
                {c.name} · {c.gas}
                {!c.active && " · Inativo"}
              </h2>
              <p className="text-sm text-zinc-400">
                {c.chargeKg.toString()} kg ·{" "}
                {c.assessment.tonnes?.toLocaleString("pt-PT", {
                  maximumFractionDigits: 4,
                }) ?? "—"}{" "}
                t CO₂eq
              </p>
            </div>
            <div className="text-sm">
              <p className={c.confirmed ? "text-teal-200" : "text-amber-300"}>
                {c.confirmed
                  ? "Enquadramento confirmado"
                  : "Por confirmar pelo HSA"}
              </p>
              <p>{c.assessment.reason}</p>
              {c.nextDue && <p>Próxima pesquisa: {formatDate(c.nextDue)}</p>}
            </div>
          </header>
          <details>
            <summary className="cursor-pointer py-2">Dados do circuito</summary>
            <CircuitForm equipmentId={id} circuit={c} />
          </details>
          <details>
            <summary className="cursor-pointer py-2">
              Existente em 1 de janeiro
            </summary>
            <form
              action={saveGasOpening}
              className="grid max-w-3xl gap-3 sm:grid-cols-3"
            >
              <input type="hidden" name="equipmentId" value={id} />
              <input type="hidden" name="circuitId" value={c.id} />
              <Input
                label="Ano"
                name="year"
                type="number"
                value={new Date().getFullYear()}
                required
              />
              <Input
                label="Quantidade (kg)"
                name="kg"
                type="number"
                step="0.000001"
                required
              />
              <Input
                label="Fonte / motivo da correção"
                name="source"
                required
              />
              <Submit>Guardar saldo inicial</Submit>
            </form>
          </details>
          <div className="space-y-2">
            {c.incidents.map((i) => (
              <div
                key={i.id}
                className="border-l-2 border-amber-300 pl-3 text-sm"
              >
                <p>{i.description}</p>
                <p className="text-zinc-400">
                  Detetada: {formatDate(i.detectedAt)} ·{" "}
                  {i.verifiedAt
                    ? `Verificada: ${formatDate(i.verifiedAt)}`
                    : i.repairedAt
                      ? `Reparada · Verificar até ${formatDate(followupWindow(i.repairedAt).deadline)}`
                      : "Por reparar"}
                </p>
              </div>
            ))}
          </div>
          {c.active && c.profile.containsGas && (
            <details>
              <summary className="cursor-pointer py-3 font-semibold text-teal-200">
                Registar intervenção / fuga
              </summary>
              <PreservingHsaForm
                action={recordGasEvent}
                className="grid gap-3 md:grid-cols-2"
              >
                <input type="hidden" name="equipmentId" value={id} />
                <input type="hidden" name="circuitId" value={c.id} />
                <GasEventFields
                  initial={{
                    kind: "VISIT",
                    occurredAt: formatLisbonDateTimeInput(new Date()),
                  }}
                  incidents={c.incidents
                    .filter((i) => !i.verifiedAt)
                    .map((i) => ({
                      id: i.id,
                      label:
                        formatDate(i.detectedAt) +
                        " · " +
                        i.description.slice(0, 80),
                    }))}
                  alerts={alerts
                    .filter((a) => a.status === "OPEN")
                    .map((a) => ({
                      id: a.id,
                      label: formatDate(a.reportedAt) + " · " + a.location,
                    }))}
                />
                <Submit>Guardar intervenção</Submit>
              </PreservingHsaForm>
            </details>
          )}
          <h3 className="font-semibold">Histórico de intervenções</h3>
          {!c.events.length && (
            <p className="text-sm text-zinc-400">
              Sem intervenções registadas.
            </p>
          )}
          {c.events.map((e) => (
            <div
              key={e.id}
              id={e.id}
              className="grid scroll-mt-24 gap-2 border-t border-zinc-800 py-3 text-sm sm:grid-cols-[12rem_1fr]"
            >
              <p>
                {formatDate(e.occurredAt)} ·{" "}
                {eventKinds[e.kind as keyof typeof eventKinds]}
              </p>
              <div className="min-w-0">
                <p className="break-words">{e.description}</p>
                {e.serviceReference && <p>Ficha: {e.serviceReference}</p>}
                {e.kind === "VISIT" && (
                  <p className="text-zinc-400">
                    Pesquisa realizada: {e.searchPerformed ? "Sim" : "Não"}
                  </p>
                )}
                {e.alertId && (
                  <a
                    href={`#alert-${e.alertId}`}
                    className="block min-h-11 py-3 text-teal-200"
                  >
                    Sinalização:{" "}
                    {alerts.find((a) => a.id === e.alertId)?.location}
                  </a>
                )}
                <p className="text-zinc-400">
                  {e.technician} · {e.company} · Certificado {e.certificate}
                </p>
                {e.result && (
                  <p
                    className={
                      ["PASS", "REPAIRED", "NOT_CONFIRMED"].includes(e.result)
                        ? "text-teal-200"
                        : "text-amber-300"
                    }
                  >
                    {e.kind === "VISIT"
                      ? visitResults[e.result as keyof typeof visitResults]
                      : e.result === "PASS"
                        ? "Conforme / sem fuga"
                        : "Não conforme / fuga"}
                  </p>
                )}
                {e.kind === "FOLLOWUP" &&
                  (() => {
                    const repair = c.events.find(
                      (r) =>
                        r.incidentId === e.incidentId &&
                        (r.kind === "REPAIR" ||
                          (r.kind === "VISIT" && r.result === "REPAIRED")) &&
                        r.occurredAt <= e.occurredAt,
                    );
                    return (
                      repair && (
                        <p
                          className={
                            e.occurredAt >
                            followupWindow(repair.occurredAt).deadline
                              ? "text-amber-300"
                              : "text-zinc-400"
                          }
                        >
                          {e.operatingHours?.toString()} h de funcionamento ·{" "}
                          {e.occurredAt >
                          followupWindow(repair.occurredAt).deadline
                            ? "Verificada fora de prazo"
                            : "Verificada no prazo"}
                        </p>
                      )
                    );
                  })()}
                <p>
                  Perdido:{" "}
                  {e.lostKg == null
                    ? e.kind === "VISIT" && e.result === "NOT_CONFIRMED"
                      ? "Não registado"
                      : "Desconhecido"
                    : `${e.lostKg.toString()} kg`}{" "}
                  · Recuperado: {e.recoveredKg?.toString() ?? "—"} kg ·
                  Carregado: {e.chargedKg?.toString() ?? "—"} kg
                </p>
                {e.kind === "VISIT" && (
                  <p className="text-zinc-400">
                    Carregado por origem · Novo:{" "}
                    {e.chargedNewKg?.toString() ?? "—"} kg · Reciclado:{" "}
                    {e.chargedRecycledKg?.toString() ?? "—"} kg · Valorizado:{" "}
                    {e.chargedReclaimedKg?.toString() ?? "—"} kg
                  </p>
                )}
                {e.evidenceUrl && (
                  <a
                    className="text-teal-200"
                    href={e.evidenceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Comprovativo
                  </a>
                )}
                <GasEventEditor
                  event={e}
                  equipmentId={id}
                  alertLabel={alerts.find((a) => a.id === e.alertId)?.location}
                />
                {audits.some((a) => a.entityId === e.id) && (
                  <details className="mt-2">
                    <summary className="min-h-11 cursor-pointer py-3">
                      Histórico de correções
                    </summary>
                    {audits
                      .filter((a) => a.entityId === e.id)
                      .map((a) => (
                        <div
                          key={a.id}
                          className="space-y-2 border-t border-zinc-800 py-3"
                        >
                          <p>
                            {formatLisbonDateTimeInput(a.createdAt).replace(
                              "T",
                              " ",
                            )}{" "}
                            ·{" "}
                            {actors.find((u) => u.id === a.actorId)?.name ||
                              a.actorId}
                          </p>
                          <p>{a.reason}</p>
                          <details>
                            <summary className="cursor-pointer py-2">
                              Valores anteriores e corrigidos
                            </summary>
                            <GasEventChanges data={a.data} />
                          </details>
                        </div>
                      ))}
                  </details>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
    </HsaShell>
  );
}
function CircuitForm({
  equipmentId,
  circuit: c,
}: {
  equipmentId: string;
  circuit?: Awaited<ReturnType<typeof hsaCircuits>>[number];
}) {
  return (
    <form action={saveCircuit} className="grid gap-3 md:grid-cols-2">
      <input type="hidden" name="equipmentId" value={equipmentId} />
      <input type="hidden" name="id" value={c?.id || ""} />
      <Input label="Circuito" name="name" value={c?.name} required />
      <Input
        label="Carga nominal por circuito (kg)"
        name="chargeKg"
        type="number"
        step="0.000001"
        value={c?.chargeKg.toString()}
        required
      />
      <GasFields
        initial={
          c
            ? {
                gas: c.gas,
                annex: c.annex,
                gwp: c.gwp?.toString() || "",
                gwpSource: c.gwpSource,
              }
            : undefined
        }
      />
      <Field label="Tipo de equipamento">
        <select
          className={inputClass}
          name="category"
          defaultValue={c?.category}
        >
          {Object.entries(circuitCategories).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Input
        label="Entrada em serviço"
        name="commissionedAt"
        type="date"
        value={c ? dateValue(c.commissionedAt) : undefined}
        required
      />
      <Check
        name="hermetic"
        label="Hermeticamente fechado"
        checked={c?.hermetic}
      />
      <Check
        name="hermeticLabel"
        label="Rotulado como hermeticamente fechado"
        checked={c?.hermeticLabel}
      />
      <Check
        name="residential"
        label="Instalado em edifício residencial"
        checked={c?.residential}
      />
      <Check
        name="detector"
        label="Sistema automático de deteção de fugas instalado"
        checked={c?.detector}
      />
      <Check
        name="active"
        label="Circuito ativo"
        checked={c ? c.active : true}
      />
      <Check
        name="confirmed"
        label="Enquadramento revisto pelo HSA"
        checked={c?.confirmed}
      />
      <Input
        label="Fundamentação / referência documental"
        name="confirmation"
        value={c?.confirmation}
        required={c?.confirmed}
      />
      {c && <Input label="Motivo da alteração" name="reason" required />}
      <Submit>Guardar circuito</Submit>
    </form>
  );
}
