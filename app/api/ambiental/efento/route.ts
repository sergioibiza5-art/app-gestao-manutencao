import { getPrisma } from "@/lib/prisma";
import { efentoKeyHash, receiveEfentoSnapshot } from "@/lib/efento-service";
import { EfentoError } from "@/lib/efento";

export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  const key = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{40,100})$/)?.[1];
  if (!key) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const gateway = await getPrisma().environmentalGateway.findUnique({ where: { keyHash: efentoKeyHash(key) }, select: { id: true, active: true } });
  if (!gateway?.active) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!request.headers.get("content-type")?.includes("application/json")) return Response.json({ error: "JSON required" }, { status: 415 });
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "Missing body" }, { status: 400 });
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const result = await reader.read(); if (result.done) break;
    size += result.value.length;
    if (size > 128000) { await reader.cancel(); return Response.json({ error: "Body too large" }, { status: 413 }); }
    chunks.push(result.value);
  }
  try {
    const result = await receiveEfentoSnapshot(gateway.id, JSON.parse(Buffer.concat(chunks).toString("utf8")));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof EfentoError) return Response.json({ error: "Invalid measurements" }, { status: 400 });
    console.error("Efento ingestion failed", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Temporarily unavailable" }, { status: 503 });
  }
}
