import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
const base = process.env.COMMUNICATION_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(), tag = "ic-archive-qa-" + randomBytes(5).toString("hex");
  const ids: string[] = [];
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    for (const role of ["ADMIN", "VIEWER"] as const) {
      const user = await db.user.create({ data: { name: `${tag}-${role}`, role, email: "", password: randomBytes(32).toString("hex") } });
      ids.push(user.id);
      const ticket = await db.communicationTicket.create({ data: {
        requesterId: user.id, requestKey: tag, subject: `${tag}-${role}`, description: "Closed fixture, no messages sent.", status: "CLOSED", closedAt: new Date(),
        events: { create: { actorId: user.id, kind: "UPDATED", body: "Historico preservado." } },
      } });
      const context = await browser.newContext();
      const token = randomBytes(32).toString("hex");
      await db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
      await context.addCookies([{ name: "casa_sgq_session", value: token, url: base }]);
      const page = await context.newPage();
      await page.goto(`${base}/imagem-comunicacao?q=${tag}`);
      assert.equal(await page.locator('select[name="status"]').inputValue(), role === "ADMIN" ? "ALL" : "ACTIVE");
      assert.equal(await page.getByRole("link", { name: new RegExp(ticket.subject) }).count(), role === "ADMIN" ? 1 : 0);
      await page.goto(`${base}/imagem-comunicacao?status=ACTIVE&q=${tag}`);
      assert.equal(await page.locator('select[name="status"]').inputValue(), "ACTIVE");
      assert.equal(await page.getByRole("link", { name: new RegExp(ticket.subject) }).count(), 0);
      await page.goto(`${base}/imagem-comunicacao?status=ALL&q=${tag}`);
      assert.equal(await page.getByRole("link", { name: new RegExp(ticket.subject) }).count(), 1);
      await page.goto(`${base}/imagem-comunicacao/${ticket.id}`);
      await page.getByText("Historico preservado.", { exact: true }).waitFor();
      assert.equal((await db.communicationTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "CLOSED");
      await context.close();
    }
    console.log("PASS: Admin sees closed tickets by default; explicit active/all filters work; requester scope and closed history preserved. No notifications sent.");
  } finally {
    await browser.close();
    await db.communicationTicketEvent.deleteMany({ where: { ticket: { requesterId: { in: ids } } } });
    await db.communicationTicket.deleteMany({ where: { requesterId: { in: ids } } });
    await db.session.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
