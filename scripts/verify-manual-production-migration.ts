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
    const schema = "manual_production_qa_" + randomBytes(5).toString("hex");
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET LOCAL search_path TO "${schema}", public`);
    await db.query('CREATE TABLE "Equipment" (id TEXT PRIMARY KEY); CREATE TABLE "ProductionBatch" (id TEXT PRIMARY KEY, "equipmentId" TEXT NOT NULL REFERENCES "Equipment"(id) ON DELETE RESTRICT)');
    await db.query('INSERT INTO "Equipment" VALUES (\'used\'); INSERT INTO "ProductionBatch" VALUES (\'existing\', \'used\')');
    await db.query(readFileSync("prisma/migrations/20261210110000_manual_production/migration.sql", "utf8"));
    await db.query('INSERT INTO "ProductionBatch" VALUES (\'manual\', NULL)');
    assert.deepEqual((await db.query('SELECT * FROM "ProductionBatch" ORDER BY id')).rows, [{ id: "existing", equipmentId: "used" }, { id: "manual", equipmentId: null }]);
    await db.query("ROLLBACK");
    console.log("PASS: nullable equipment supports manual batches, existing references preserved; isolated schema rolled back.");
  } finally { await db.query("ROLLBACK").catch(() => undefined); await db.end(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
