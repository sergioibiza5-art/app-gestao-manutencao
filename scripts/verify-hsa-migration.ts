import { loadEnvConfig } from "@next/env";
import { Client } from "pg";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
loadEnvConfig(process.cwd());
async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  url.hostname = url.hostname.replace("-pooler", "");
  url.searchParams.delete("sslmode");
  const client = new Client({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const schema = "hsa_qa_" + randomBytes(6).toString("hex");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    await client.query(
      readFileSync(
        "prisma/migrations/20261203100000_hsa_module/migration.sql",
        "utf8",
      ),
    );
    await client.query(
      readFileSync(
        "prisma/migrations/20261203140000_hsa_leak_reports_visits/migration.sql",
        "utf8",
      ),
    );
    const tables = await client.query(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=$1 AND table_name LIKE 'Hsa%'",
      [schema],
    );
    if (tables.rows[0].n !== 11)
      throw new Error("Unexpected migration table count");
    await client.query("ROLLBACK");
    console.log(
      "PASS: additive HSA migration executes and rolls back; no existing data changed.",
    );
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.end();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Migration test failed");
  process.exitCode = 1;
});
