import { simpleEnvironmentalStatus, temperatureZones, pressureZones, type EnvironmentalType } from "@/lib/environmental";

export const efentoUnmappedZone = "EFENTO_POR_ASSOCIAR";
export type EfentoValue = { type: EnvironmentalType; value: number | null; error: boolean };
export type EfentoSensor = { serial: string; name: string; timestamp: Date; periodSeconds: number; values: EfentoValue[] };
const types: Record<string, EnvironmentalType> = { "1": "TEMPERATURE", "2": "HUMIDITY", "4": "PRESSURE" };
export class EfentoError extends Error {}
export function parseEfentoSnapshot(input: unknown, now = new Date()): EfentoSensor[] {
  if (!input || typeof input !== "object" || !Array.isArray((input as { sensors?: unknown }).sensors)) throw new EfentoError("Invalid snapshot");
  const rows = (input as { sensors: unknown[] }).sensors;
  if (!rows.length || rows.length > 128) throw new EfentoError("Invalid sensor count");
  const seen = new Set<string>();
  return rows.map(raw => {
    if (!raw || typeof raw !== "object") throw new EfentoError("Invalid sensor");
    const row = raw as Record<string, unknown>, serial = String(row.i || "").toUpperCase(), name = String(row.n || "").trim();
    const seconds = Number(row.d), periodSeconds = Number(row.o);
    if (!/^[0-9A-F]{12}$/.test(serial) || !name || name.length > 160 || seen.has(serial)) throw new EfentoError("Invalid sensor identity");
    seen.add(serial);
    if (!Number.isInteger(seconds) || seconds < 946684800 || seconds * 1000 > now.getTime() + 300000 || !Number.isInteger(periodSeconds) || periodSeconds < 1 || periodSeconds > 86400 || !Array.isArray(row.m) || row.m.length > 8) throw new EfentoError("Invalid sensor time or channels");
    const values: EfentoValue[] = [], channelTypes = new Set<string>();
    for (const rawValue of row.m) {
      if (!rawValue || typeof rawValue !== "object") throw new EfentoError("Invalid channel");
      const channel = rawValue as Record<string, unknown>, type = types[String(channel.t)];
      if (!type) continue;
      if (channelTypes.has(type)) throw new EfentoError("Repeated channel type");
      channelTypes.add(type);
      const error = channel.e != null && channel.e !== "" && channel.e !== 0 && channel.e !== "0";
      const missing = channel.v == null || String(channel.v).trim() === "";
      const value = Number(channel.v);
      if (!missing && (!Number.isFinite(value) || Math.abs(value) > 9999999 || (type === "HUMIDITY" && (value < 0 || value > 100)))) throw new EfentoError("Invalid measurement");
      values.push({ type, value: error || missing ? null : value, error: error || missing });
    }
    if (!values.length) throw new EfentoError("No supported channels");
    return { serial, name, timestamp: new Date(seconds * 1000), periodSeconds, values };
  });
}
export function suggestedEfentoZone(sensor: EfentoSensor) {
  return !sensor.values.some(value => value.type === "PRESSURE") && temperatureZones.includes(sensor.name as typeof temperatureZones[number]) ? sensor.name : null;
}
export function validEfentoZone(zone: string, pressure: boolean) {
  return (pressure ? pressureZones : temperatureZones).some(value => value === zone);
}
export function efentoReading(sensor: EfentoSensor, value: EfentoValue, zone: string | null) {
  if (value.value === null || value.error) return null;
  return { timestamp: sensor.timestamp, hour: sensor.timestamp.toLocaleTimeString("pt-PT", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit", hour12: false }), sensor: `EFENTO:${sensor.serial}`, zone: zone || efentoUnmappedZone, type: value.type, value: value.value.toFixed(2), status: simpleEnvironmentalStatus(value.type, value.value) };
}
