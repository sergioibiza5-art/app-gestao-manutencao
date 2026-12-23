import { Wifi, Save } from "lucide-react";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { isQualityRole } from "@/lib/quality-roles";
import { pressureZones, temperatureZones } from "@/lib/environmental";
import { type EfentoValue } from "@/lib/efento";
import { inputClass } from "@/app/components/ui";
import { associateEfentoSensor } from "./efento-actions";
import { EfentoRefresh } from "./efento-refresh";

const dateTime = (date: Date | null) => date ? date.toLocaleString("pt-PT", { timeZone: "Europe/Lisbon" }) : "Sem ligação recebida";
export async function EfentoPanel() {
  const user = await requireUser(), gateways = await getPrisma().environmentalGateway.findMany({ select: { id: true, name: true, active: true, lastSeenAt: true, sensors: { orderBy: { name: "asc" }, select: { id: true, name: true, serial: true, zone: true, periodSeconds: true, lastMeasurementAt: true, values: true } } } });
  if (!gateways.length) return null;
  const editable = !user.productionCoordinator && (["ADMIN", "MANAGER"].includes(user.role) || isQualityRole(user.role)), now = new Date().getTime();
  return <section id="efento-live" aria-label="Sensores Efento" className="space-y-4 border-y border-zinc-800 py-5"><EfentoRefresh />
    <h2 className="flex items-center gap-2 text-xl font-semibold"><Wifi size={21} />Sensores Efento</h2>
    {gateways.map(gateway => <div key={gateway.id} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{gateway.name}</h3><span className={gateway.active && gateway.lastSeenAt && now - gateway.lastSeenAt.getTime() < 180000 ? "text-sm text-teal-700" : "text-sm text-amber-800"}>{!gateway.active ? "Desativado" : gateway.lastSeenAt && now - gateway.lastSeenAt.getTime() < 180000 ? "Recolha ativa" : "Sem contacto recente"}</span></div>
      <p className="text-sm text-zinc-500">Última ligação: {dateTime(gateway.lastSeenAt)}</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead><tr>{["Sensor", "Leituras", "Última medição", "Estado", "Sala / par de salas"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>
        {gateway.sensors.map(sensor => {
          const values = sensor.values as EfentoValue[], pressure = values.some(value => value.type === "PRESSURE"), stale = now - sensor.lastMeasurementAt.getTime() > Math.max(180, 3 * sensor.periodSeconds) * 1000;
          return <tr key={sensor.id} className="border-t border-zinc-800"><td className="p-2"><strong>{sensor.name}</strong><div className="text-xs text-zinc-500">{sensor.serial}</div></td><td className="p-2 tabular-nums">{values.map(value => <div key={value.type}>{value.value === null || value.error ? "Sem valor válido" : `${value.value.toLocaleString("pt-PT")} ${value.type === "TEMPERATURE" ? "°C" : value.type === "HUMIDITY" ? "%" : "Pa"}`}</div>)}</td><td className="p-2">{dateTime(sensor.lastMeasurementAt)}</td><td className="p-2">{stale ? <span className="text-rose-700">Medição desatualizada</span> : values.some(value => value.error) ? <span className="text-rose-700">Erro de medição</span> : !sensor.zone ? <span className="text-amber-800">Por associar</span> : "A receber"}</td><td className="p-2">{editable ? <form action={associateEfentoSensor} className="flex min-w-[230px] gap-2"><input type="hidden" name="sensorId" value={sensor.id} /><select name="zone" aria-label={`Sala de ${sensor.name}`} defaultValue={sensor.zone || ""} className={inputClass}><option value="">Por associar</option>{(pressure ? pressureZones : temperatureZones).map(zone => <option key={zone} value={zone}>{zone}</option>)}</select><button title="Guardar associação" aria-label={`Guardar associação de ${sensor.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-zinc-800 text-teal-700"><Save size={18} /></button></form> : sensor.zone || "Por associar"}</td></tr>;
        })}
      </tbody></table></div>
      {!gateway.sensors.length && <p className="text-sm text-zinc-500">A aguardar a primeira recolha.</p>}
    </div>)}
  </section>;
}
