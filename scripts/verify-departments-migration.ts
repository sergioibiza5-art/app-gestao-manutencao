import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

loadEnvConfig(process.cwd());
async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  url.hostname = url.hostname.replace("-pooler", ""); url.searchParams.delete("sslmode");
  const db = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("BEGIN");
    const schema = "department_qa_" + randomBytes(5).toString("hex");
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET LOCAL search_path TO "${schema}", public`);
    await db.query('CREATE TABLE "User" (id TEXT PRIMARY KEY, name TEXT); INSERT INTO "User" VALUES (\'existing\', \'Existing\'), (\'head\', \'Head\')');
    await db.query(readFileSync("prisma/migrations/20261211090000_departments/migration.sql", "utf8"));
    assert.deepEqual((await db.query('SELECT "departmentId", "attendanceCode" FROM "User" WHERE id=\'existing\'')).rows, [{ departmentId: null, attendanceCode: null }]);
    await db.query('INSERT INTO "Department" (id,name,"nameKey","responsibleId","updatedAt") VALUES (\'dept\',\'Test\',\'test\',\'head\',NOW()); UPDATE "User" SET "departmentId"=\'dept\', "attendanceCode"=\'25\' WHERE id=\'existing\'');
    await db.query('DELETE FROM "User" WHERE id=\'head\'');
    assert.equal((await db.query('SELECT "responsibleId" FROM "Department"')).rows[0].responsibleId, null);
    await db.query('DELETE FROM "Department"');
    assert.equal((await db.query('SELECT "departmentId" FROM "User"')).rows[0].departmentId, null);
    await db.query("ROLLBACK");
    console.log("PASS: isolated migration preserves users, nullable assignment and safe removal of responsible/department.");
  } finally { await db.query("ROLLBACK").catch(() => undefined); await db.end(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
