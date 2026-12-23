"use server";
import { revalidatePath } from "next/cache";
import { requireEnvironmentalManagement } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { efentoUnmappedZone, validEfentoZone, type EfentoValue } from "@/lib/efento";

export async function associateEfentoSensor(form: FormData) {
  const user = await requireEnvironmentalManagement(), id = String(form.get("sensorId") || ""), zone = String(form.get("zone") || "");
  if (!id || id.length > 100) return;
  const db = getPrisma(), identity = await db.environmentalGatewaySensor.findUnique({ where: { id }, select: { gatewayId: true } });
  if (!identity) return;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"efento:" + identity.gatewayId})::bigint)`;
    const sensor = await tx.environmentalGatewaySensor.findUniqueOrThrow({ where: { id } });
    const values = sensor.values as EfentoValue[], pressure = values.some(value => value.type === "PRESSURE");
    if (zone && !validEfentoZone(zone, pressure)) return;
    if (sensor.zone === (zone || null)) return;
    await tx.environmentalGatewaySensor.update({ where: { id }, data: { zone: zone || null, mappingHistory: `${sensor.mappingHistory}\n${new Date().toISOString()} ${user.id}: ${sensor.zone || "unmapped"} -> ${zone || "unmapped"}` } });
    await tx.environmentalReading.updateMany({ where: { sensor: `EFENTO:${sensor.serial}`, import: { source: "EFENTO" } }, data: { zone: zone || efentoUnmappedZone } });
  }, { timeout: 30000 });
  revalidatePath("/ambiental");
}
