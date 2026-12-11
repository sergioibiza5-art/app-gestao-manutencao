import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

loadEnvConfig(process.cwd());
async function main() {
  const url = new URL(process.env.DATABASE_URL!); url.hostname = url.hostname.replace("-pooler", ""); url.searchParams.delete("sslmode");
  const db = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } }); await db.connect();
  try {
    await db.query("BEGIN"); const schema = "timebank_qa_" + randomBytes(5).toString("hex");
    await db.query(`CREATE SCHEMA "${schema}"`); await db.query(`SET LOCAL search_path TO "${schema}", public`);
    await db.query('CREATE TABLE "User" (id TEXT PRIMARY KEY); INSERT INTO "User" VALUES (\'person\')');
    await db.query(readFileSync("prisma/migrations/20261211100000_time_bank/migration.sql", "utf8"));
    await db.query(readFileSync("prisma/migrations/20261211110000_time_bank_partial_absences/migration.sql", "utf8"));
    await db.query('INSERT INTO "TimeBankProfile" (id,"userId","updatedAt") VALUES (\'profile\',\'person\',NOW())');
    assert.equal((await db.query('SELECT "openingMinutes" FROM "TimeBankProfile"')).rows[0].openingMinutes, null);
    await db.query("SAVEPOINT invalid_lunch");
    await assert.rejects(db.query('UPDATE "TimeBankProfile" SET "lunchMinutes"=15'), (e: { code?: string }) => e.code === "23514");
    await db.query("ROLLBACK TO SAVEPOINT invalid_lunch");
    await db.query("SAVEPOINT invalid_opening");
    await assert.rejects(db.query('UPDATE "TimeBankProfile" SET "openingMinutes"=60'), (e: { code?: string }) => e.code === "23514");
    await db.query("ROLLBACK TO SAVEPOINT invalid_opening");
    await db.query("ROLLBACK"); console.log("PASS: isolated time-bank migration preserves users, requires complete opening balances and valid lunch settings.");
  } finally { await db.query("ROLLBACK").catch(() => undefined); await db.end(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
