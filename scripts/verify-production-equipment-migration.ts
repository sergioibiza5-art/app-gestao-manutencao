import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

loadEnvConfig(process.cwd());
async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  url.hostname = url.hostname.replace("-pooler", "");
  url.searchParams.delete("sslmode");
  const db = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("BEGIN");
    const schema = "production_scope_qa_" + randomBytes(5).toString("hex");
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET LOCAL search_path TO "${schema}", public`);
    await db.query('CREATE TABLE "Equipment" (id TEXT PRIMARY KEY); CREATE TABLE "ProductionBatch" ("equipmentId" TEXT)');
    await db.query('INSERT INTO "Equipment" (id) VALUES (\'used\'), (\'unused\'); INSERT INTO "ProductionBatch" ("equipmentId") VALUES (\'used\')');
    await db.query(readFileSync("prisma/migrations/20261210100000_production_equipment_selection/migration.sql", "utf8"));
    const result = await db.query('SELECT id, "productionEnabled" FROM "Equipment" ORDER BY id');
    assert.deepEqual(result.rows, [{ id: "unused", productionEnabled: false }, { id: "used", productionEnabled: true }]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM "ProductionBatch"')).rows[0].n, 1);
    await db.query("ROLLBACK");
    console.log("PASS: migration defaults to false, preserves previously used equipment and existing batches; isolated schema rolled back.");
  } finally { await db.query("ROLLBACK").catch(() => undefined); await db.end(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
