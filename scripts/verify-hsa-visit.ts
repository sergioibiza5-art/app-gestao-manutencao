import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { hsaCircuits } from "@/lib/hsa-data";
import { hsaReportData } from "@/lib/hsa-reports";
loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright",
);
const base = process.env.HSA_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(),
    tag = "visit-qa-" + randomBytes(5).toString("hex");
  const user = await db.user.create({
    data: { name: tag, role: "HSA", password: tag, email: "" },
  });
  const equipment = await db.equipment.create({
    data: {
      name: tag,
      code: tag,
      category: "QA",
      hsaProfile: { create: { containsGas: true } },
    },
  });
  const profile = await db.hsaEquipment.findUniqueOrThrow({
    where: { equipmentId: equipment.id },
  });
  const circuit = await db.hsaCircuit.create({
    data: {
      profileId: profile.id,
      name: "Circuit QA",
      gas: "R410A",
      annex: "I",
      gwp: 2088,
      gwpSource: "QA",
      chargeKg: 5,
      category: "AC",
      commissionedAt: new Date("2026-01-01T12:00Z"),
      confirmed: true,
      confirmation: "QA",
    },
  });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      }),
      page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    const token = randomBytes(32).toString("hex");
    await db.session.create({
      data: {
        token,
        userId: user.id,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await context.addCookies([
      { name: "casa_sgq_session", value: token, url: base },
    ]);
    const url = `${base}/hsa/gases/${equipment.id}`;
    const report = async (suffix: string, day: string) => {
      await page.goto(url);
      await page
        .getByText("Sinalizar suspeita de fuga", { exact: true })
        .click();
      const form = page
        .locator("form")
        .filter({ has: page.locator('[name="reportedAt"]') })
        .first();
      assert.equal(await form.locator('[name="certificate"]').count(), 0);
      assert.equal(await form.locator('[name="lostKg"]').count(), 0);
      await form.locator('[name="reportedAt"]').fill(`2026-11-${day}T10:00`);
      await form.locator('[name="location"]').fill(tag + suffix);
      await form
        .locator('[name="description"]')
        .fill("Ruído observado na tubagem; fluido por confirmar.");
      await form
        .getByRole("button", { name: "Registar suspeita", exact: true })
        .click();
      await page.getByText("Suspeita registada.", { exact: true }).waitFor();
      return db.hsaLeakAlert.findFirstOrThrow({
        where: { equipmentId: equipment.id, location: tag + suffix },
      });
    };
    const alert = await report("-reported", "10");
    assert.equal(alert.status, "OPEN");
    assert.equal(alert.reportedById, user.id);
    assert.equal(alert.reportedByName, user.name);
    const alertEdit = page.getByTestId(`edit-alert-${alert.id}`);
    await alertEdit.locator("summary").click();
    await alertEdit
      .locator('[name="location"]')
      .fill(tag + "-reported (local corrigido)");
    await alertEdit.locator('[name="reason"]').fill("QA location correction");
    await alertEdit
      .getByRole("button", { name: "Guardar correção", exact: true })
      .click();
    await alertEdit
      .getByText("Sinalização corrigida.", { exact: true })
      .waitFor();
    assert.equal(
      (await db.hsaLeakAlert.findUniqueOrThrow({ where: { id: alert.id } }))
        .location,
      tag + "-reported (local corrigido)",
    );
    assert.equal(
      await db.hsaGasEvent.count({ where: { circuitId: circuit.id } }),
      0,
    );
    await page.goto(`${base}/hsa`);
    assert.ok(
      (await page.locator("body").innerText()).includes(tag + "-reported"),
    );
    const openVisit = async () => {
      await page.goto(url);
      await page
        .getByText("Registar intervenção / fuga", { exact: true })
        .click();
      return page
        .locator("form")
        .filter({ has: page.locator('select[name="kind"]') });
    };
    const fillTech = async (
      form: ReturnType<typeof page.locator>,
      date: string,
    ) => {
      await form.locator('[name="occurredAt"]').fill(date);
      await form.locator('[name="technician"]').fill("QA certified technician");
      await form.locator('[name="certificate"]').fill("QA-CERT");
      await form.locator('[name="company"]').fill("QA contractor");
      await form
        .locator('[name="description"]')
        .fill("Confirmação e reparação por soldadura na mesma visita.");
    };
    let form = await openVisit();
    assert.equal(await form.locator('[name="kind"]').inputValue(), "VISIT");
    await fillTech(form, "2026-11-12T10:00");
    await form.locator('[name="alertId"]').selectOption(alert.id);
    await form.locator('[name="result"]').selectOption("REPAIRED");
    await form.locator('[name="searchPerformed"]').check();
    await form.locator('[name="serviceReference"]').fill(tag + "-sheet1");
    await form.locator('[name="chargedNewKg"]').fill("2");
    await form.locator('[name="chargedRecycledKg"]').fill("1");
    await form
      .locator('[name="recoveryPlant"]')
      .fill("QA plant, address and certificate");
    await form.locator('[name="recoveredKg"]').fill("0.4");
    await form.locator('[name="recoveryUse"]').selectOption("SAME");
    await form.locator('[name="lostKg"]').fill("0.5");
    await form.locator('[name="lossMethod"]').selectOption("MEASURED");
    await form
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await page.getByText("Intervenção guardada.", { exact: true }).waitFor();
    const visit = await db.hsaGasEvent.findFirstOrThrow({
      where: { circuitId: circuit.id },
    });
    assert.equal(visit.kind, "VISIT");
    assert.equal(Number(visit.chargedKg), 3);
    assert.equal(visit.gasOrigin, "MIXED");
    assert.equal(visit.alertId, alert.id);
    assert.equal(visit.searchPerformed, true);
    assert.equal(
      await db.hsaGasEvent.count({ where: { circuitId: circuit.id } }),
      1,
    );
    assert.ok(visit.incidentId);
    const incident = await db.hsaIncident.findUniqueOrThrow({
      where: { id: visit.incidentId },
    });
    assert.equal(incident.repairedAt?.valueOf(), visit.occurredAt.valueOf());
    assert.equal(incident.verifiedAt, null);
    assert.equal(
      (await db.hsaLeakAlert.findUniqueOrThrow({ where: { id: alert.id } }))
        .status,
      "CONFIRMED",
    );
    assert.equal(
      (await hsaCircuits())
        .find((c) => c.id === circuit.id)!
        .nextDue?.valueOf(),
      circuit.commissionedAt.valueOf(),
    );
    const totals = () =>
      hsaReportData("FGAS", 2026).then((r) =>
        r.data.GASES.find((g) => g.equipment === tag)!,
      );
    const total = await totals();
    assert.equal(total.chargedKg, 3);
    assert.equal(total.chargedNewKg, 2);
    assert.equal(total.chargedRecycledKg, 1);
    assert.equal(total.recoveredKg, 0.4);
    assert.equal(total.lostKg, 0.5);
    form = await openVisit();
    await form.locator('[name="kind"]').selectOption("FOLLOWUP");
    await fillTech(form, "2026-11-14T10:00");
    await form.locator('[name="incidentId"]').selectOption(incident.id);
    await form.locator('[name="result"]').selectOption("PASS");
    await form.locator('[name="operatingHours"]').fill("24");
    await form
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await page.getByText("Intervenção guardada.", { exact: true }).waitFor();
    assert.ok(
      (await db.hsaIncident.findUniqueOrThrow({ where: { id: incident.id } }))
        .verifiedAt,
    );
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLSelectElement>('select[name="kind"]')
          ?.value === "VISIT" &&
        !!document.querySelector('input[name="chargedNewKg"]'),
    );
    const noLeak = await report("-water-no-leak", "16");
    form = await openVisit();
    await fillTech(form, "2026-11-17T10:00");
    await form.locator('[name="alertId"]').selectOption(noLeak.id);
    await form.locator('[name="result"]').selectOption("NOT_CONFIRMED");
    await form.locator('[name="searchPerformed"]').check();
    await form
      .locator('[name="description"]')
      .fill("Não se confirmou fuga de refrigerante; tubagem de água.");
    await form.locator('[name="lostKg"]').fill("0.2");
    await form.locator('[name="lossMethod"]').selectOption("MEASURED");
    await form
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await form.locator('p[role="alert"]').waitFor();
    assert.equal(
      (await db.hsaLeakAlert.findUniqueOrThrow({ where: { id: noLeak.id } }))
        .status,
      "OPEN",
    );
    assert.equal(
      await db.hsaGasEvent.count({ where: { alertId: noLeak.id } }),
      0,
    );
    await form.locator('[name="lostKg"]').fill("");
    await form.locator('[name="lossMethod"]').selectOption("UNKNOWN");
    await form
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await page.getByText("Intervenção guardada.", { exact: true }).waitFor();
    assert.equal(
      (await db.hsaLeakAlert.findUniqueOrThrow({ where: { id: noLeak.id } }))
        .status,
      "NOT_CONFIRMED",
    );
    assert.equal(
      (await db.hsaGasEvent.findFirstOrThrow({ where: { alertId: noLeak.id } }))
        .incidentId,
      null,
    );
    assert.equal(
      await db.hsaIncident.count({ where: { circuitId: circuit.id } }),
      1,
    );
    assert.equal((await totals()).chargedKg, 3);
    form = await openVisit();
    await fillTech(form, "2026-11-18T10:00");
    await form.locator('[name="result"]').selectOption("REPAIRED");
    await form.locator('[name="serviceReference"]').fill(tag + "-sheet1");
    await form
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await form.locator('p[role="alert"]').waitFor();
    assert.ok(
      (await form.locator('p[role="alert"]').innerText()).includes("Já existe"),
    );
    assert.equal(
      await db.hsaGasEvent.count({ where: { circuitId: circuit.id } }),
      3,
    );
    await page.goto(url);
    const edit = page.getByTestId(`edit-event-${visit.id}`);
    await edit.locator("summary").click();
    await edit.locator('[name="chargedNewKg"]').fill("4");
    await edit
      .locator('[name="reason"]')
      .fill("QA correction to virgin quantity");
    await edit
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await edit.getByText("Alterações guardadas.", { exact: true }).waitFor();
    assert.equal((await totals()).chargedKg, 5);
    assert.equal(
      await db.hsaGasEvent.count({ where: { circuitId: circuit.id } }),
      3,
    );
    assert.ok(
      (await db.hsaIncident.findUniqueOrThrow({ where: { id: incident.id } }))
        .verifiedAt,
    );
    await edit.locator('[name="result"]').selectOption("NOT_CONFIRMED");
    await edit.locator('[name="reason"]').fill("Invalid loss removal QA");
    await edit
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await edit.locator('p[role="alert"]').waitFor();
    assert.equal(
      (await db.hsaGasEvent.findUniqueOrThrow({ where: { id: visit.id } }))
        .result,
      "REPAIRED",
    );
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 1,
        ),
        false,
      );
      await page.screenshot({
        path: `outputs/hsa-visit-${width}.png`,
        fullPage: true,
      });
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS: observer report without certificate/quantities; one linked technical visit confirms and repairs; split charge totals counted once; follow-up still required; no-leak resolution; duplicate-sheet rejection; audited quantity correction and linked-follow-up protection; desktop/tablet/mobile. No real records changed or email sent.",
    );
  } finally {
    await browser.close();
    await db.hsaAudit.deleteMany({ where: { actorId: user.id } });
    await db.hsaGasEvent.deleteMany({ where: { circuitId: circuit.id } });
    await db.hsaIncident.deleteMany({ where: { circuitId: circuit.id } });
    await db.hsaLeakAlert.deleteMany({ where: { equipmentId: equipment.id } });
    await db.hsaCircuit.delete({ where: { id: circuit.id } });
    await db.hsaEquipment.delete({ where: { id: profile.id } });
    await db.equipment.delete({ where: { id: equipment.id } });
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
