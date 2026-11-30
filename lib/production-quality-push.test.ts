import test from "node:test";
import assert from "node:assert/strict";
import { qualityPushPayload } from "./production-quality-push";

test("CQ system notification identifies the lot and opens its exact call", () => {
  const call = { id: "call1", batchId: "batch1", batch: { lot: "260539", line: "SL1", equipment: { code: "MCC_1", name: "Campos" } } };
  const message = qualityPushPayload(call);
  assert.equal(message.title, "Novo pedido de controlo de qualidade");
  assert.equal(message.body, "Lote 260539 · SL1 · MCC_1");
  assert.equal(message.url, "/producao?lote=batch1#cq-call1");
  assert.equal(message.tag, "quality-call-call1");
  assert.equal(qualityPushPayload(call).tag, message.tag);
  assert.ok(qualityPushPayload({ ...call, batch: { ...call.batch, equipment: { code: null, name: "Campos" } } }).body.includes("Campos"));
});
