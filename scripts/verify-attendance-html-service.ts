import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { previewAttendance, confirmAttendance } from "@/lib/time-bank-service";
import { attendanceHtmlFixture } from "./fixtures/attendance-html";
loadEnvConfig(process.cwd());
async function main() {
  const db = getPrisma(), tag = "html-qa-" + randomBytes(5).toString("hex"), ids: string[] = [], departments: string[] = [];
  try {
    const head = await db.user.create({ data: { name: tag, role: "TICKET", email: "", password: randomBytes(32).toString("hex") } }); ids.push(head.id);
    const department = await db.department.create({ data: { name: tag, nameKey: tag, responsibleId: head.id } }); departments.push(department.id);
    const codes = ["QA" + randomBytes(5).toString("hex").toUpperCase(), "QA" + randomBytes(5).toString("hex").toUpperCase()];
    const people = [];
    for (const code of codes) { const p = await db.user.create({ data: { name: tag + code, role: "BASIC", email: "", departmentId: department.id, attendanceCode: code } }); ids.push(p.id); people.push(p); }
    const bytes = new TextEncoder().encode(attendanceHtmlFixture(people.map((p, i) => ({ code: codes[i], name: p.name, days: [{ date: "01/09/2026 (ter.)", punches: ["08:00", "12:00", "12:30", "16:40"] }] }))));
    const source = [{ name: "production.htm", bytes }];
    const preview = await previewAttendance(head, source, "2026-09-01", "2026-09-30");
    assert.equal(preview.people.length, 2); assert.equal(preview.count, 2);
    assert.equal((await confirmAttendance(head, preview.id)).changed, 2);
    assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 0);
    assert.equal(await db.attendanceDay.count({ where: { userId: { in: ids }, status: "PENDING" } }), 2);
    const again = await previewAttendance(head, source, "2026-09-01", "2026-09-30");
    assert.equal((await confirmAttendance(head, again.id)).same, 2);
    assert.equal(await db.attendanceDay.count({ where: { userId: { in: ids } } }), 2);
    const bad = new TextEncoder().encode(attendanceHtmlFixture([{ code: "UNMAPPEDQA", name: "Unknown", days: [{ date: "01/09/2026" }] }]));
    await assert.rejects(() => previewAttendance(head, [{ name: "bad.htm", bytes: bad }], "2026-09-01", "2026-09-30"), /não associado/);
    console.log("PASS: multi-person HTM import, explicit code matching, reimport idempotency, unknown-code rejection; all days pending and no bank movements. Only fixtures changed.");
  } finally {
    await db.timeBankEvent.deleteMany({ where: { userId: { in: ids } } });
    await db.timeBankMovement.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await db.attendanceUpload.deleteMany({ where: { actorId: { in: ids } } });
    await db.timeBankProfile.deleteMany({ where: { userId: { in: ids } } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { departmentId: null } });
    await db.department.deleteMany({ where: { id: { in: departments } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
