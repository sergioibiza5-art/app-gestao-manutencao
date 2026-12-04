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
  const client = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const schema = "ic_qa_" + randomBytes(6).toString("hex");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    await client.query(readFileSync("prisma/migrations/20261204100000_communication_tickets/migration.sql", "utf8"));
    const tables = await client.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_name LIKE 'Communication%'", [schema]);
    assert.equal(tables.rows[0].n, 3);
    await client.query("ROLLBACK");
    console.log("PASS: additive communication migration creates three tables and rolls back without changing existing data.");
  } finally { await client.query("ROLLBACK").catch(() => undefined); await client.end(); }
}
main().catch(e => { console.error(e instanceof Error ? e.message : "Migration test failed"); process.exitCode = 1; });
