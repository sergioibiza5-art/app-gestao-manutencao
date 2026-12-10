import { productionEquipmentLabel } from "@/lib/production";
import { getPrisma } from "@/lib/prisma";
import { sendPushNotifications, type PushNotificationPayload } from "@/lib/push-notifications";

export function qualityPushPayload(call: { id: string; batchId: string; batch: { lot: string; line: string; equipment: { code: string | null; name: string } | null } }): PushNotificationPayload {
  return {
    title: "Novo pedido de controlo de qualidade",
    body: `Lote ${call.batch.lot} · ${call.batch.line} · ${productionEquipmentLabel(call.batch.equipment)}`,
    url: `/producao?lote=${encodeURIComponent(call.batchId)}#cq-${encodeURIComponent(call.id)}`,
    tag: `quality-call-${call.id}`,
  };
}

export async function notifyQualityPush(callId: string, send = sendPushNotifications) {
  const db = getPrisma(), channel = "production-quality-push";
  const call = await db.productionQualityCall.findUnique({ where: { id: callId }, include: { batch: { include: { equipment: { select: { code: true, name: true } } } } } });
  const result = { sent: 0, skipped: 0, disabled: 0, failed: 0 };
  if (!call || call.arrivedAt || call.endedAt || call.batch.status !== "OPEN") return result;
  const subscriptions = await db.pushSubscription.findMany({
    where: { active: true, user: { active: true, role: "SGQ", qualityExecutor: true } }, select: { id: true, userId: true },
  });
  const payload = qualityPushPayload(call);
  for (const subscription of subscriptions) {
    try {
      const sent = await db.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${channel}), hashtext(${callId + subscription.id}))`;
        const deliveryChannel = `${channel}/${subscription.id}`;
        const previous = await tx.alertDigestDelivery.findUnique({ where: { userId_digestDate_channel: { userId: subscription.userId, digestDate: callId, channel: deliveryChannel } } });
        if (previous) return "skipped";
        const device = await tx.pushSubscription.findFirst({ where: { id: subscription.id, userId: subscription.userId, active: true, user: { active: true, role: "SGQ", qualityExecutor: true } } });
        const pending = await tx.productionQualityCall.findUnique({ where: { id: callId }, include: { batch: { select: { status: true } } } });
        if (!device || !pending || pending.arrivedAt || pending.endedAt || pending.batch.status !== "OPEN") return "skipped";
        const delivery = await send([subscription.userId], payload, { subscriptionIds: [subscription.id], ttlSeconds: 1200, urgency: "high" });
        if (!delivery.sent) return delivery.disabled ? "disabled" : "skipped";
        await tx.alertDigestDelivery.create({ data: { userId: subscription.userId, digestDate: callId, channel: deliveryChannel, subject: payload.title } });
        return "sent";
      }, { timeout: 30_000 });
      result[sent]++;
    } catch (error) {
      result.failed++;
      console.error("Alerta push CQ:", subscription.id, error instanceof Error ? error.message : "Falha de envio");
    }
  }
  return result;
}
