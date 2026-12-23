import { Gauge, Save, SlidersHorizontal, Thermometer, Wifi } from "lucide-react";
import { type EnvironmentalGatewaySensor } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { isQualityRole } from "@/lib/quality-roles";
import { pressureZones, temperatureZones } from "@/lib/environmental";
import { type EfentoValue } from "@/lib/efento";
import { inputClass, Panel } from "@/app/components/ui";
import { DetailsOpenButton } from "@/app/components/details-open-button";
import { DetailsPopup } from "@/app/components/details-modal";
import { associateEfentoSensor } from "./efento-actions";
import { EfentoRefresh } from "./efento-refresh";

type Sensor = Pick<EnvironmentalGatewaySensor, "id" | "name" | "serial" | "zone" | "periodSeconds" | "lastMeasurementAt" | "values">;
const valuesOf = (sensor: Sensor) => sensor.values as EfentoValue[];
const isPressure = (sensor: Sensor) => valuesOf(sensor).some(value => value.type === "PRESSURE");
const dateTime = (date: Date | null) => date ? date.toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" }) : "Sem ligação recebida";
const shortTime = (date: Date) => date.toLocaleString("pt-PT", { timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function SensorStatus({ sensor, now }: { sensor: Sensor; now: number }) {
  const stale = now - sensor.lastMeasurementAt.getTime() > Math.max(180, 3 * sensor.periodSeconds) * 1000;
  const error = valuesOf(sensor).some(value => value.error);
  return <span className={`inline-flex items-center gap-1.5 text-xs ${stale || error ? "text-rose-700" : "text-teal-700"}`}><span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${stale || error ? "bg-rose-600" : "bg-teal-600"}`} />{stale ? "Desatualizada" : error ? "Erro de medição" : "A receber"}</span>;
}

function Measurement({ sensor, type }: { sensor: Sensor; type: EfentoValue["type"] }) {
  const value = valuesOf(sensor).find(value => value.type === type);
  if (!value || value.error || value.value === null) return <span title="Sem medição válida" className="text-zinc-500">—</span>;
  return <span className="whitespace-nowrap tabular-nums"><strong className="text-base font-semibold">{value.value.toLocaleString("pt-PT")}</strong>{" "}<span className="text-xs text-zinc-500">{type === "TEMPERATURE" ? "°C" : type === "HUMIDITY" ? "%" : "Pa"}</span></span>;
}

function LiveReadings({ sensors, pressure, now }: { sensors: Sensor[]; pressure?: boolean; now: number }) {
  const Icon = pressure ? Gauge : Thermometer;
  const title = pressure ? "Pressões diferenciais" : "Temperatura e humidade";
  return <section aria-label={title} className="min-w-0">
    <h3 className="mb-3 flex items-center gap-2 font-semibold"><Icon size={18} className={pressure ? "text-sky-700" : "text-teal-700"} />{title}<span className="ml-auto text-xs font-normal text-zinc-500">{sensors.length} sensores</span></h3>
    <table className="w-full table-fixed text-left text-sm"><colgroup><col className={pressure ? "w-[42%] sm:w-[30%]" : "w-[34%] sm:w-[23%]"} /><col />{!pressure && <col />}<col className="hidden sm:table-column sm:w-[24%]" /><col className="hidden sm:table-column sm:w-[23%]" /></colgroup>
      <thead><tr className="border-b border-zinc-800 text-xs text-zinc-500"><th className="py-2 pr-2 font-medium">{pressure ? "Par de salas" : "Sala"}</th><th className="px-1 py-2 font-medium">{pressure ? "Pressão" : "Temp."}</th>{!pressure && <th className="px-1 py-2 font-medium">Humidade</th>}<th className="hidden px-1 py-2 font-medium sm:table-cell">Medição</th><th className="hidden py-2 pl-1 font-medium sm:table-cell">Estado</th></tr></thead>
      <tbody>{sensors.map(sensor => <tr key={sensor.id} data-testid={`efento-reading-${sensor.id}`} className="border-b border-zinc-800">
        <td className="py-3 pr-2"><span title={`${sensor.name} · ${sensor.serial}`} className="block break-words font-medium">{sensor.zone || sensor.name}</span><div className="mt-1 space-y-1 sm:hidden"><div className="text-xs text-zinc-500">{shortTime(sensor.lastMeasurementAt)}</div><SensorStatus sensor={sensor} now={now} /></div></td>
        <td className="px-1 py-3"><Measurement sensor={sensor} type={pressure ? "PRESSURE" : "TEMPERATURE"} /></td>{!pressure && <td className="px-1 py-3"><Measurement sensor={sensor} type="HUMIDITY" /></td>}
        <td title={dateTime(sensor.lastMeasurementAt)} className="hidden px-1 py-3 text-xs tabular-nums text-zinc-500 sm:table-cell">{shortTime(sensor.lastMeasurementAt)}</td><td className="hidden py-3 pl-1 sm:table-cell"><SensorStatus sensor={sensor} now={now} /></td>
      </tr>)}</tbody>
    </table>
    {!sensors.length && <p className="py-4 text-sm text-zinc-500">Sem sensores deste tipo.</p>}
  </section>;
}

function Associations({ id, sensors }: { id: string; sensors: Sensor[] }) {
  return <DetailsPopup id={id} title="Associações dos sensores" maxWidth="max-w-3xl"><Panel><h3 className="mb-5 pr-12 text-lg font-semibold">Associações dos sensores</h3>
    {sensors.map(sensor => <div key={sensor.id} data-testid={`efento-association-${sensor.id}`} className="grid min-w-0 gap-2 border-t border-zinc-800 py-3 sm:grid-cols-[1fr_1.5fr] sm:items-center">
      <div className="min-w-0"><p className="break-words text-sm font-medium">{sensor.name}</p><p className="text-xs text-zinc-500">{sensor.serial}</p></div>
      <form action={associateEfentoSensor} className="flex min-w-0 gap-2"><input type="hidden" name="sensorId" value={sensor.id} /><select name="zone" aria-label={`Sala de ${sensor.name}`} defaultValue={sensor.zone || ""} className={`${inputClass} min-w-0`}><option value="">Por associar</option>{(isPressure(sensor) ? pressureZones : temperatureZones).map(zone => <option key={zone} value={zone}>{zone}</option>)}</select><button title="Guardar associação" aria-label={`Guardar associação de ${sensor.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-zinc-800 text-teal-700"><Save size={18} /></button></form>
    </div>)}
  </Panel></DetailsPopup>;
}

export async function EfentoPanel() {
  const user = await requireUser(), gateways = await getPrisma().environmentalGateway.findMany({ select: { id: true, name: true, active: true, lastSeenAt: true, sensors: { orderBy: { name: "asc" }, select: { id: true, name: true, serial: true, zone: true, periodSeconds: true, lastMeasurementAt: true, values: true } } } });
  if (!gateways.length) return null;
  const editable = !user.productionCoordinator && (["ADMIN", "MANAGER"].includes(user.role) || isQualityRole(user.role)), now = new Date().getTime();
  return <section id="efento-live" aria-label="Sensores Efento" className="scroll-mt-24 space-y-4 border-y border-zinc-800 py-5"><EfentoRefresh />
    <h2 className="flex items-center gap-2 text-xl font-semibold"><Wifi size={21} />Sensores em direto</h2>
    {gateways.map(gateway => {
      const active = gateway.active && gateway.lastSeenAt && now - gateway.lastSeenAt.getTime() < 180000;
      const pending = gateway.sensors.filter(sensor => !sensor.zone).length, modalId = `efento-associations-${gateway.id}`;
      return <div key={gateway.id} data-testid={`efento-gateway-${gateway.id}`} className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
          <div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h3 className="text-sm font-medium">{gateway.name}</h3><span className={`inline-flex items-center gap-1.5 text-xs ${active ? "text-teal-700" : "text-amber-800"}`}><span aria-hidden="true" className={`size-1.5 rounded-full ${active ? "bg-teal-600" : "bg-amber-600"}`} />{!gateway.active ? "Desativado" : active ? "Recolha ativa" : "Sem contacto recente"}</span></div><p className="text-xs text-zinc-500">Última ligação: {dateTime(gateway.lastSeenAt)}</p></div>
          <div className="flex flex-wrap items-center gap-3">{pending > 0 && <span className="text-xs text-amber-800">{pending} por associar</span>}{editable && <DetailsOpenButton targetId={modalId} className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-800 px-3 text-sm"><SlidersHorizontal size={16} />Associações</DetailsOpenButton>}</div>
        </div>
        <div className="grid min-w-0 gap-6 xl:grid-cols-2"><LiveReadings sensors={gateway.sensors.filter(sensor => !isPressure(sensor))} now={now} /><LiveReadings sensors={gateway.sensors.filter(isPressure)} pressure now={now} /></div>
        {editable && <Associations id={modalId} sensors={gateway.sensors} />}
      </div>;
    })}
  </section>;
}
