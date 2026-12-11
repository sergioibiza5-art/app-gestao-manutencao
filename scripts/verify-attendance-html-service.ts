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
    assert.equal(await db.attendanceDay.count({ where: { userId: { in: ids }, status: "NEEDS_CONFIG" } }), 2);
    const again = await previewAttendance(head, source, "2026-09-01", "2026-09-30");
    assert.equal((await confirmAttendance(head, again.id)).same, 2);
    assert.equal(await db.attendanceDay.count({ where: { userId: { in: ids } } }), 2);
    const departedCode = "QA" + randomBytes(5).toString("hex").toUpperCase();
    const departed = await db.user.create({ data: { name: tag + "departed", role: "BASIC", email: "", attendanceCode: departedCode } }); ids.push(departed.id);
    const unknownCode = "QA" + randomBytes(5).toString("hex").toUpperCase();
    const skipped = [{ code: unknownCode, name: "Unknown", days: [{ date: "01/09/2026" }] }, { code: departedCode, name: departed.name, days: [{ date: "01/09/2026" }] }];
    const allIgnored = new TextEncoder().encode(attendanceHtmlFixture(skipped));
    await assert.rejects(() => previewAttendance(head, [{ name: "empty.htm", bytes: allIgnored }], "2026-09-01", "2026-09-30"), /Todos os 2 números iTIME foram ignorados/);
    const mixed = new TextEncoder().encode(attendanceHtmlFixture([{ code: codes[0], name: people[0].name, department: "Departamento antigo", days: [{ date: "02/09/2026", punches: ["08:00", "12:00", "12:30", "16:30"] }] }, ...skipped]));
    const filtered = await previewAttendance(head, [{ name: "mixed.htm", bytes: mixed }], "2026-09-01", "2026-09-30");
    assert.equal(filtered.count, 1); assert.deepEqual(filtered.ignored, { codes: [unknownCode, departedCode], days: 2 });
    const upload = await db.attendanceUpload.findUniqueOrThrow({ where: { id: filtered.id } });
    assert.equal((upload.payload as unknown[]).length, 1);
    assert.equal((await confirmAttendance(head, filtered.id)).changed, 1);
    assert.equal(await db.attendanceDay.count({ where: { userId: departed.id } }), 0);
    const foreign = await db.department.create({ data: { name: tag + "foreign", nameKey: tag + "foreign" } }); departments.push(foreign.id);
    await db.user.update({ where: { id: people[1].id }, data: { departmentId: foreign.id } });
    await assert.rejects(() => previewAttendance(head, source, "2026-09-01", "2026-09-30"), /não estás autorizado/);
    assert.equal(await db.timeBankMovement.count({ where: { userId: { in: ids } } }), 0);
    console.log("PASS: HTM multi-person import, current department, ignored unknown/unassigned codes, empty import rejection, scope protection, idempotency; no real records or bank movements changed.");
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
