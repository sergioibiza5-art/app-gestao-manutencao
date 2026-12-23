import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { efentoReading, parseEfentoSnapshot, suggestedEfentoZone } from "@/lib/efento";

export const efentoKeyHash = (key: string) => createHash("sha256").update(key).digest("hex");
export async function receiveEfentoSnapshot(gatewayId: string, payload: unknown) {
  const sensors = parseEfentoSnapshot(payload), db = getPrisma(), now = new Date();
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"efento:" + gatewayId})::bigint)`;
    const gateway = await tx.environmentalGateway.findUniqueOrThrow({ where: { id: gatewayId } });
    if (!gateway.active) throw new Error("Gateway disabled");
    const day = now.toISOString().slice(0, 10);
    const batch = await tx.environmentalImport.upsert({ where: { fileHash: `efento:${gatewayId}:${day}` }, create: { fileHash: `efento:${gatewayId}:${day}`, fileName: `${gateway.name} · ${day}`, source: "EFENTO" }, update: {} });
    let inserted = 0;
    for (const sensor of sensors) {
      const existing = await tx.environmentalGatewaySensor.findUnique({ where: { gatewayId_serial: { gatewayId, serial: sensor.serial } } });
      const zone = existing?.zone ?? (existing ? null : suggestedEfentoZone(sensor));
      if (!existing || sensor.timestamp >= existing.lastMeasurementAt) await tx.environmentalGatewaySensor.upsert({ where: { gatewayId_serial: { gatewayId, serial: sensor.serial } }, create: { gatewayId, serial: sensor.serial, name: sensor.name, zone, periodSeconds: sensor.periodSeconds, lastMeasurementAt: sensor.timestamp, values: sensor.values }, update: { name: sensor.name, periodSeconds: sensor.periodSeconds, lastMeasurementAt: sensor.timestamp, values: sensor.values } });
      const readings = sensor.values.map(value => efentoReading(sensor, value, zone)).filter(value => value !== null);
      const result = await tx.environmentalReading.createMany({ data: readings.map(reading => ({ ...reading, importId: batch.id })), skipDuplicates: true }); inserted += result.count;
    }
    await tx.environmentalImport.update({ where: { id: batch.id }, data: { rowsCount: { increment: inserted } } });
    await tx.environmentalGateway.update({ where: { id: gatewayId }, data: { lastSeenAt: now } });
    return { inserted, sensors: sensors.length };
  }, { timeout: 30000 });
}
