import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import webPush from "web-push";
import { getPrisma } from "@/lib/prisma";
import { notifyQualityPush, qualityPushPayload } from "@/lib/production-quality-push";
import { sendPushNotifications } from "@/lib/push-notifications";
loadEnvConfig(process.cwd());

async function main() {
  const db = getPrisma(), tag = `push-qa-${randomBytes(4).toString("hex")}`, users: string[] = [];
  let equipmentId = "", batchId = "", callId = "";
  const originalSend = webPush.sendNotification;
  const env = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: process.env.VAPID_SUBJECT };
  const keys = webPush.generateVAPIDKeys();
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = "mailto:qa@example.invalid";
  const sent: { endpoint: string; payload: string; options: webPush.RequestOptions | undefined }[] = [];
  let failRetry = true;
  webPush.sendNotification = async (subscription, payload, options) => {
    if (subscription.endpoint.endsWith("-expired")) throw Object.assign(new Error("Expired"), { statusCode: 410 });
    if (subscription.endpoint.endsWith("-retry") && failRetry) throw new Error("Simulated network failure");
    sent.push({ endpoint: subscription.endpoint, payload: String(payload), options });
    return { statusCode: 201, body: "", headers: {} };
  };
  try {
    const make = async (suffix: string, role: "SGQ" | "TICKET", qualityExecutor: boolean, active = true) => {
      const user = await db.user.create({ data: { name: `${tag}-${suffix}`, email: "", role, qualityExecutor, active } }); users.push(user.id); return user;
    };
    const quality = await make("quality", "SGQ", true), denied = await make("denied", "SGQ", false), wrong = await make("wrong", "TICKET", true), inactive = await make("inactive", "SGQ", true, false);
    const device = async (userId: string, suffix: string, active = true) => db.pushSubscription.create({ data: { userId, endpoint: `https://example.invalid/${tag}-${suffix}`, p256dh: "qa", auth: "qa", active } });
    const a = await device(quality.id, "a"), b = await device(quality.id, "b");
    for (const u of [denied, wrong, inactive]) await device(u.id, u.id);
    await device(quality.id, "disabled", false);
    equipmentId = (await db.equipment.create({ data: { code: tag, name: tag, category: "QA" } })).id;
    const batch = await db.productionBatch.create({ data: { reference: tag, lot: tag, equipmentId, createdById: quality.id, status: "OPEN", startedAt: new Date() } }); batchId = batch.id;
    const call = await db.productionQualityCall.create({ data: { batchId, calledAt: new Date() } }); callId = call.id;
    const ours = () => sent.filter(s => s.endpoint.includes(tag));
    await notifyQualityPush(callId);
    assert.deepEqual(ours().map(s => s.endpoint).sort(), [a.endpoint, b.endpoint].sort());
    for (const message of ours()) {
      const payload = JSON.parse(message.payload);
      assert.equal(payload.url, `/producao?lote=${batchId}#cq-${callId}`);
      assert.ok(payload.body.includes(tag));
      assert.equal(message.options?.TTL, 1200); assert.equal(message.options?.urgency, "high"); assert.equal(message.options?.timeout, 8000);
    }
    await notifyQualityPush(callId); assert.equal(ours().length, 2);
    const c = await device(quality.id, "c");
    await notifyQualityPush(callId); assert.equal(ours().length, 3); assert.equal(ours().at(-1)?.endpoint, c.endpoint);
    const retry = await device(quality.id, "retry");
    await notifyQualityPush(callId);
    const deliveryWhere = { userId: quality.id, digestDate: callId, channel: `production-quality-push/${retry.id}` };
    assert.equal(await db.alertDigestDelivery.count({ where: deliveryWhere }), 0);
    failRetry = false;
    await notifyQualityPush(callId); assert.equal(ours().length, 4);
    assert.equal(await db.alertDigestDelivery.count({ where: deliveryWhere }), 1);
    const expired = await device(quality.id, "expired");
    await notifyQualityPush(callId);
    assert.equal((await db.pushSubscription.findUniqueOrThrow({ where: { id: expired.id } })).active, false);
    await device(quality.id, "new");
    await db.productionQualityCall.update({ where: { id: callId }, data: { arrivedAt: new Date(), technicianId: quality.id } });
    await notifyQualityPush(callId); assert.equal(ours().length, 4);
    await db.productionQualityCall.update({ where: { id: callId }, data: { arrivedAt: null, technicianId: null } });
    await db.productionBatch.update({ where: { id: batchId }, data: { status: "DONE" } });
    await notifyQualityPush(callId); assert.equal(ours().length, 4);
    await db.productionBatch.update({ where: { id: batchId }, data: { status: "OPEN" } });
    await db.user.update({ where: { id: quality.id }, data: { qualityExecutor: false } });
    await notifyQualityPush(callId); assert.equal(ours().length, 4);
    const payload = qualityPushPayload({ ...call, batch: { ...batch, equipment: { code: tag, name: tag } } });
    const filtered = await sendPushNotifications([quality.id], payload, { subscriptionIds: [a.id] });
    assert.equal(filtered.sent, 1); assert.equal(ours().length, 5); assert.equal(ours().at(-1)?.endpoint, a.endpoint);
    assert.equal(ours().at(-1)?.options?.TTL, undefined);
    delete process.env.VAPID_PRIVATE_KEY;
    assert.equal((await sendPushNotifications([quality.id], payload)).sent, 0); assert.equal(ours().length, 5);
    const handlers: Record<string, (event: unknown) => void> = {};
    const waits: Promise<unknown>[] = [];
    const shown: unknown[] = [], opened: string[] = [];
    let navigated = false;
    let clients: { navigate: (url: string) => Promise<void>; focus: () => Promise<void> }[] = [];
    vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self: {
      addEventListener: (name: string, handler: (event: unknown) => void) => { handlers[name] = handler; },
      registration: { showNotification: async (title: string, options: unknown) => { shown.push({ title, options }); } },
      clients: { matchAll: async () => clients, openWindow: async (url: string) => { opened.push(url); } },
    } });
    handlers.push({ data: { json: () => payload }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    await Promise.all(waits); assert.equal(shown.length, 1);
    handlers.notificationclick({ notification: { close() {}, data: { url: payload.url } }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    await Promise.all(waits); assert.equal(opened[0], payload.url);
    clients = [{ navigate: async (url: string) => { assert.equal(url, payload.url); navigated = true; }, focus: async () => { assert.equal(navigated, true); } }];
    handlers.notificationclick({ notification: { close() {}, data: { url: payload.url } }, waitUntil: (p: Promise<unknown>) => { waits.push(p); } });
    await Promise.all(waits);
    console.log("PASS: CQ push reaches only active authorized SGQ devices without email; per-device dedup and retry; expired device disabled; started/closed/revoked calls suppressed; legacy sender preserved; worker shows notification without open app windows and click opens exact CQ. Transport simulated: no real device notifications sent.");
  } finally {
    webPush.sendNotification = originalSend;
    for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (callId) await db.alertDigestDelivery.deleteMany({ where: { digestDate: callId, channel: { startsWith: "production-quality-push/" } } });
    if (batchId) { await db.productionQualityCall.deleteMany({ where: { batchId } }); await db.productionBatch.delete({ where: { id: batchId } }); }
    if (equipmentId) await db.equipment.delete({ where: { id: equipmentId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
