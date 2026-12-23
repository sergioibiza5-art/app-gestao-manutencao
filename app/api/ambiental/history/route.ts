import { getCurrentUser } from "@/lib/auth";
import { canAccessEnvironmental } from "@/lib/environmental-access";
import { getPrisma } from "@/lib/prisma";
import { pressureZones, temperatureZones } from "@/lib/environmental";
import { sampleHistory, type HistorySeries } from "@/lib/environmental-history";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const channels = [
  { type: "TEMPERATURE", label: "Temperatura", unit: "°C" },
  { type: "HUMIDITY", label: "Humidade", unit: "%" },
  { type: "PRESSURE", label: "Pressão diferencial", unit: "Pa" },
];

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword || !canAccessEnvironmental(user)) return Response.json({ error: "Sem acesso ao módulo Ambiental." }, { status: 403, headers });
  const params = new URL(request.url).searchParams;
  const from = new Date(params.get("from") || ""), to = new Date(params.get("to") || "");
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || to.getTime() - from.getTime() > 31 * 86400000) {
    return Response.json({ error: "Seleciona um intervalo válido, até 31 dias." }, { status: 400, headers });
  }
  const db = getPrisma(), sensorId = params.get("sensorId"), zone = params.get("zone"), type = params.get("type");
  if (sensorId && sensorId.length > 100) return Response.json({ error: "Sensor inválido." }, { status: 400, headers });
  const sensor = sensorId ? await db.environmentalGatewaySensor.findUnique({ where: { id: sensorId }, select: { serial: true, periodSeconds: true } }) : null;
  if (sensorId ? !sensor : !zone || ![...temperatureZones, ...pressureZones].some(allowed => allowed === zone) || !channels.some(channel => channel.type === type)) return Response.json({ error: "Sala ou sensor não encontrado." }, { status: 404, headers });
  try {
    const rows = await db.environmentalReading.findMany({
      where: { timestamp: { gte: from, lte: to }, ...(sensor ? { sensor: `EFENTO:${sensor.serial}`, import: { source: "EFENTO" } } : { zone: zone!, type: type! }) },
      orderBy: [{ timestamp: "desc" }, { id: "desc" }], take: 60001,
      select: { timestamp: true, type: true, value: true },
    });
    const truncated = rows.length > 60000;
    const readings = rows.slice(0, 60000).reverse();
    let sampled = false;
    const series: HistorySeries[] = channels.flatMap(channel => {
      const points = readings.filter(row => row.type === channel.type).map(row => ({ timestamp: row.timestamp.getTime(), value: Number(row.value) }));
      if (!points.length) return [];
      const samples = sampleHistory(points); sampled ||= samples.length < points.length;
      // Infer the source cadence for imported reports; Efento provides it explicitly.
      const deltas = points.slice(1).map((point, i) => point.timestamp - points[i].timestamp).filter(delta => delta > 0).sort((a, b) => a - b);
      const cadence = sensor?.periodSeconds || (deltas[Math.floor(deltas.length / 2)] || 60000) / 1000;
      const gapStarts = points.slice(1).flatMap((point, i) => point.timestamp - points[i].timestamp > Math.max(180, 3 * cadence) * 1000 ? [{ timestamp: points[i].timestamp + 1, value: null }] : []);
      const plot = [...samples, ...gapStarts].sort((a, b) => a.timestamp - b.timestamp);
      return [{ ...channel, points: plot, count: points.length, min: Math.min(...points.map(point => point.value)), max: Math.max(...points.map(point => point.value)) }];
    });
    return Response.json({ series, count: readings.length, truncated, sampled }, { headers });
  } catch (error) {
    console.error("Falha na consulta do histórico ambiental", error);
    return Response.json({ error: "Não foi possível carregar o histórico. Tenta novamente." }, { status: 503, headers });
  }
}
