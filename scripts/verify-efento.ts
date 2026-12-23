import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { receiveEfentoSnapshot, efentoKeyHash } from "@/lib/efento-service";

loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), key = randomBytes(32).toString("base64url"), serial = "AA" + randomBytes(5).toString("hex").toUpperCase(), now = Math.floor(Date.now() / 60000) * 60;
  let gatewayId: string | undefined;
  try {
    const gateway = await db.environmentalGateway.create({ data: { name: "QA Efento " + serial, keyHash: efentoKeyHash(key) } }); gatewayId = gateway.id;
    const sensor = { i: serial, n: "VEST", d: String(now), o: "60", m: [{ t: "1", v: "19.3", e: null }, { t: "2", v: "56", e: null }] };
    assert.deepEqual(await receiveEfentoSnapshot(gateway.id, { sensors: [sensor] }), { inserted: 2, sensors: 1 });
    assert.deepEqual(await receiveEfentoSnapshot(gateway.id, { sensors: [sensor] }), { inserted: 0, sensors: 1 });
    const mapped = await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { gatewayId_serial: { gatewayId, serial } } });
    assert.equal(mapped.zone, "VEST");
    await receiveEfentoSnapshot(gateway.id, { sensors: [{ ...sensor, d: String(now - 60), n: "Older name" }] });
    assert.equal((await db.environmentalGatewaySensor.findUniqueOrThrow({ where: { id: mapped.id } })).name, "VEST");
    await assert.rejects(() => receiveEfentoSnapshot(gateway.id, { sensors: [sensor, { ...sensor, i: "invalid" }] }));
    assert.equal(await db.environmentalReading.count({ where: { sensor: `EFENTO:${serial}` } }), 4);
    const base = process.env.EFENTO_TEST_URL;
    if (base) {
      const url = base + "/api/ambiental/efento", headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
      assert.equal((await fetch(url, { method: "POST", body: "{}" })).status, 401);
      assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ sensors: [sensor] }) })).status, 200);
      assert.equal((await fetch(url, { method: "POST", headers, body: "invalid JSON" })).status, 400);
      assert.equal((await fetch(url, { method: "POST", headers, body: " ".repeat(128001) })).status, 413);
      await db.environmentalGateway.update({ where: { id: gateway.id }, data: { active: false } });
      assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ sensors: [sensor] }) })).status, 401);
    }
    console.log("PASS: exact units, mapping, idempotent readings, out-of-order protection, atomic validation" + (base ? ", HTTP auth/body limits/revoked key" : "") + ". Only QA fixtures changed.");
  } finally {
    if (gatewayId) {
      await db.environmentalImport.deleteMany({ where: { fileHash: { startsWith: `efento:${gatewayId}:` } } });
      await db.environmentalGateway.delete({ where: { id: gatewayId } });
    }
    await db.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
