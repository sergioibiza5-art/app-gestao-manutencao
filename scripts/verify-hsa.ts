import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { getPrisma } from "@/lib/prisma";
import { hsaReportData } from "@/lib/hsa-reports";
import { sendHsaAlerts } from "@/lib/hsa-alerts";
import { openHsaWorkbook } from "@/lib/hsa-workbook";
import { zipSync } from "fflate";
import { gasCatalog } from "@/lib/hsa-gas-catalog";
loadEnvConfig(process.cwd());
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_PATH ||
    "C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright",
);
const base = process.env.HSA_TEST_URL || "http://localhost:3022";
async function main() {
  const db = getPrisma(),
    tag = `hsa-qa-${randomBytes(4).toString("hex")}`,
    users: string[] = [],
    templateIds: string[] = [];
  const equipment = await db.equipment.create({
    data: { name: tag, code: tag, category: "QA" },
  });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  let chemicalId = "";
  let massChemicalId = "";
  const stockIds: string[] = [];
  try {
    const make = async (
      role: "HSA" | "ADMIN" | "USER" | "SGQ" | "MANAGER",
      productionCoordinator = false,
    ) => {
      const u = await db.user.create({
        data: {
          name: tag + role + productionCoordinator,
          role,
          productionCoordinator,
          password: tag + "-private",
          email: "",
        },
      });
      users.push(u.id);
      return u;
    };
    const hsa = await make("HSA"),
      admin = await make("ADMIN"),
      operator = await make("USER"),
      sgq = await make("SGQ"),
      manager = await make("MANAGER"),
      coordinator = await make("USER", true);
    const signIn = async (id: string) => {
      const token = randomBytes(32).toString("hex");
      await db.session.create({
        data: { token, userId: id, expiresAt: new Date(Date.now() + 3600000) },
      });
      await context.addCookies([
        { name: "casa_sgq_session", value: token, url: base },
      ]);
    };
    await signIn(hsa.id);
    await page.goto(`${base}/hsa/gases/${equipment.id}`);
    await page.getByLabel("Contém gases fluorados", { exact: true }).check();
    const equipmentForm = page
      .locator("form")
      .filter({ has: page.locator('[name="containsGas"]') });
    await equipmentForm
      .getByRole("button", { name: "Guardar", exact: true })
      .click();
    await page.getByRole("status").waitFor();
    await page
      .getByText("Adicionar circuito independente", { exact: true })
      .click();
    const circuitForm = page
      .locator("form")
      .filter({ has: page.locator('[name="chargeKg"]') })
      .last();
    await circuitForm
      .getByLabel("Circuito", { exact: true })
      .fill("Circuito QA");
    await circuitForm.locator('[name="gasPreset"]').selectOption("MANUAL");
    await circuitForm.locator('[name="gas"]').fill("Unknown QA");
    await circuitForm.locator('[name="annex"]').selectOption("II1");
    await circuitForm.locator('[name="gwp"]').fill("1");
    await circuitForm.locator('[name="gwpSource"]').fill("Manual QA source");
    await circuitForm.locator('[name="gasPreset"]').selectOption("R410A");
    assert.equal(await circuitForm.locator('[name="annex"]').inputValue(), "I");
    assert.equal(
      await circuitForm.locator('[name="gwp"]').inputValue(),
      "2088",
    );
    assert.equal(
      await circuitForm.locator('[name="gwp"]').getAttribute("readonly"),
      "",
    );
    assert.equal(
      await circuitForm.locator('[name="gwpSource"]').inputValue(),
      gasCatalog.find((p) => p.gas === "R410A")!.source,
    );
    await circuitForm.locator('[name="confirmed"]').check();
    await circuitForm.locator('[name="gasPreset"]').selectOption("R32");
    assert.equal(
      await circuitForm.locator('[name="confirmed"]').isChecked(),
      false,
    );
    assert.equal(await circuitForm.locator('[name="gwp"]').inputValue(), "675");
    await circuitForm.locator('[name="gasPreset"]').selectOption("R410A");
    await circuitForm.locator('[name="category"]').selectOption("AC");
    await circuitForm.locator('[name="chargeKg"]').fill("5");
    await circuitForm.locator('[name="commissionedAt"]').fill("2026-01-01");
    await circuitForm.locator('[name="confirmed"]').check();
    await circuitForm.locator('[name="detector"]').check();
    await circuitForm
      .locator('[name="confirmation"]')
      .fill("QA regulatory review");
    await circuitForm
      .getByRole("button", { name: "Guardar circuito", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll("h2").length > 0 ||
        document.querySelector('p[role="alert"]'),
    );
    if (await page.locator('p[role="alert"]').count())
      throw new Error(await page.locator('p[role="alert"]').innerText());
    await page.getByRole("status").waitFor();
    const circuit = await db.hsaCircuit.findFirstOrThrow({
      where: { profile: { equipmentId: equipment.id } },
    });
    assert.equal(circuit.gas, "R410A");
    assert.equal(Number(circuit.gwp), 2088);
    assert.equal(
      circuit.gwpSource,
      gasCatalog.find((p) => p.gas === "R410A")!.source,
    );
    const rawCircuitHtml = await (
      await context.request.get(`${base}/hsa/gases/${equipment.id}`)
    ).text();
    const circuitAction = await page.evaluate((html: string) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const form = Array.from(doc.forms).find((f) =>
        f.querySelector('[name="chargeKg"]'),
      );
      return form
        ?.querySelector('input[name^="$ACTION_ID_"]')
        ?.getAttribute("name");
    }, rawCircuitHtml);
    assert.ok(circuitAction);
    await context.request.post(`${base}/hsa/gases/${equipment.id}`, {
      multipart: {
        [circuitAction]: "",
        equipmentId: equipment.id,
        name: "Spoof QA",
        gasPreset: "R410A",
        gas: "Forged gas",
        annex: "II1",
        gwp: "1",
        gwpSource: "Forged source",
        category: "AC",
        chargeKg: "5",
        commissionedAt: "2026-01-01",
      },
    });
    const spoof = await db.hsaCircuit.findFirstOrThrow({
      where: { name: "Spoof QA", profile: { equipmentId: equipment.id } },
    });
    assert.equal(spoof.gas, "R410A");
    assert.equal(spoof.annex, "I");
    assert.equal(Number(spoof.gwp), 2088);
    assert.equal(
      spoof.gwpSource,
      gasCatalog.find((p) => p.gas === "R410A")!.source,
    );
    assert.equal(spoof.confirmed, false);
    const addEvent = async (
      kind: string,
      time: string,
      incident?: string,
      hours?: string,
      result = "PASS",
    ) => {
      await page.goto(`${base}/hsa/gases/${equipment.id}`);
      await page
        .getByText("Registar intervenção / fuga", { exact: true })
        .click();
      const form = page
        .locator("form")
        .filter({ has: page.locator('select[name="kind"]') });
      await form.locator('[name="kind"]').selectOption(kind);
      await form.locator('[name="occurredAt"]').fill(time);
      await form.locator('[name="technician"]').fill("QA Technician");
      await form.locator('[name="certificate"]').fill("QA Certificate");
      await form.locator('[name="company"]').fill("QA Company");
      await form.locator('[name="description"]').fill(tag + " " + kind);
      if (incident)
        await form.locator('[name="incidentId"]').selectOption(incident);
      if (hours) await form.locator('[name="operatingHours"]').fill(hours);
      if (["FOLLOWUP", "CHECK"].includes(kind))
        await form.locator('[name="result"]').selectOption(result);
      if (kind === "DETECTOR")
        await form.locator('[name="result"]').selectOption("FAIL");
      await form
        .getByRole("button", { name: "Guardar intervenção", exact: true })
        .click();
      await page.waitForLoadState("networkidle");
      await page.waitForFunction(
        () =>
          document.querySelector('p[role="alert"]') ||
          Array.from(document.querySelectorAll('p[role="status"]')).some(
            (p) => p.textContent === "Intervenção guardada.",
          ),
      );
      return form;
    };
    await addEvent("LEAK", "2026-11-01T10:00");
    await page.getByRole("status").waitFor();
    const incident = await db.hsaIncident.findFirstOrThrow({
      where: { circuitId: circuit.id },
    });
    await addEvent("REPAIR", "2026-11-02T10:00", incident.id);
    await page.getByRole("status").waitFor();
    const failedForm = await addEvent(
      "FOLLOWUP",
      "2026-11-03T10:00",
      incident.id,
      "23",
    );
    await page.locator('p[role="alert"]').waitFor();
    assert.ok(
      (await page.locator('p[role="alert"]').innerText()).includes("24 horas"),
    );
    assert.equal(
      await db.hsaGasEvent.count({
        where: { circuitId: circuit.id, kind: "FOLLOWUP" },
      }),
      0,
    );
    assert.equal(new URL(page.url()).search, "");
    assert.equal(
      await failedForm.locator('[name="kind"]').inputValue(),
      "FOLLOWUP",
    );
    assert.equal(
      await failedForm.locator('[name="occurredAt"]').inputValue(),
      "2026-11-03T10:00",
    );
    assert.equal(
      await failedForm.locator('[name="incidentId"]').inputValue(),
      incident.id,
    );
    assert.equal(
      await failedForm.locator('[name="result"]').inputValue(),
      "PASS",
    );
    assert.equal(
      await failedForm.locator('[name="technician"]').inputValue(),
      "QA Technician",
    );
    assert.equal(
      await failedForm.locator('[name="certificate"]').inputValue(),
      "QA Certificate",
    );
    assert.equal(
      await failedForm.locator('[name="company"]').inputValue(),
      "QA Company",
    );
    assert.equal(
      await failedForm.locator('[name="description"]').inputValue(),
      tag + " FOLLOWUP",
    );
    assert.equal(
      await failedForm.locator('[name="operatingHours"]').inputValue(),
      "23",
    );
    assert.equal(
      await failedForm.evaluate(
        (f: HTMLFormElement) =>
          (f.closest("details") as HTMLDetailsElement).open,
      ),
      true,
    );
    await failedForm.locator('[name="occurredAt"]').fill("2026-11-04T10:00");
    await failedForm.locator('[name="operatingHours"]').fill("24");
    await failedForm
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await page.waitForLoadState("networkidle");
    await page.getByText("Intervenção guardada.", { exact: true }).waitFor();
    assert.ok(
      (await db.hsaIncident.findUniqueOrThrow({ where: { id: incident.id } }))
        .verifiedAt,
    );
    await addEvent("DETECTOR", "2026-11-05T10:00");
    await page.getByRole("status").waitFor();
    assert.equal(
      (await db.hsaCircuit.findUniqueOrThrow({ where: { id: circuit.id } }))
        .detectorTestAt,
      null,
    );
    const incompleteCheck = await addEvent(
      "CHECK",
      "2026-11-06T10:00",
      undefined,
      undefined,
      "",
    );
    await incompleteCheck.locator('p[role="alert"]').waitFor();
    assert.equal(
      await incompleteCheck.locator('[name="description"]').inputValue(),
      tag + " CHECK",
    );
    assert.equal(
      await incompleteCheck.locator('[name="occurredAt"]').inputValue(),
      "2026-11-06T10:00",
    );
    assert.equal(
      await db.hsaGasEvent.count({
        where: { circuitId: circuit.id, kind: "CHECK" },
      }),
      0,
    );
    await incompleteCheck.locator('[name="result"]').selectOption("PASS");
    await incompleteCheck
      .getByRole("button", { name: "Guardar intervenção", exact: true })
      .click();
    await page.waitForLoadState("networkidle");
    await page.getByText("Intervenção guardada.", { exact: true }).waitFor();
    assert.equal(
      await db.hsaGasEvent.count({
        where: { circuitId: circuit.id, kind: "CHECK" },
      }),
      1,
    );
    assert.equal(
      await incompleteCheck.locator('[name="description"]').inputValue(),
      "",
    );
    assert.equal(
      (
        await db.hsaGasEvent.findFirstOrThrow({
          where: { circuitId: circuit.id, kind: "LEAK" },
        })
      ).lostKg,
      null,
    );

    const editable = await db.hsaGasEvent.findFirstOrThrow({
      where: { circuitId: circuit.id, kind: "CHECK" },
    });
    await page.goto(`${base}/hsa/gases/${equipment.id}`);
    const editor = page.getByTestId(`edit-event-${editable.id}`);
    await editor.locator("summary").click();
    const stalePage = await context.newPage();
    await stalePage.goto(`${base}/hsa/gases/${equipment.id}`);
    const staleEditor = stalePage.getByTestId(`edit-event-${editable.id}`);
    await staleEditor.locator("summary").click();
    await editor.locator('[name="company"]').fill("Corrected QA company");
    await editor.locator('[name="occurredAt"]').fill("2026-11-07T10:00:15");
    await editor.locator('[name="result"]').selectOption("");
    await editor
      .locator('[name="reason"]')
      .fill("QA correction to supplier/date");
    await editor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await editor.locator('p[role="alert"]').waitFor();
    assert.equal(
      await editor.locator('[name="company"]').inputValue(),
      "Corrected QA company",
    );
    assert.equal(
      (await db.hsaGasEvent.findUniqueOrThrow({ where: { id: editable.id } }))
        .company,
      editable.company,
    );
    await editor.locator('[name="result"]').selectOption("PASS");
    await editor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await editor.getByText("Alterações guardadas.", { exact: true }).waitFor();
    const edited = await db.hsaGasEvent.findUniqueOrThrow({
      where: { id: editable.id },
    });
    assert.equal(edited.company, "Corrected QA company");
    assert.equal(edited.occurredAt.toISOString(), "2026-11-07T10:00:15.000Z");
    assert.equal(edited.createdById, editable.createdById);
    assert.equal(edited.createdAt.valueOf(), editable.createdAt.valueOf());
    const audit = await db.hsaAudit.findFirstOrThrow({
      where: { entityId: editable.id, action: "UPDATE" },
    });
    assert.equal(audit.actorId, hsa.id);
    assert.equal(audit.reason, "QA correction to supplier/date");
    assert.equal(
      (audit.data as { before: { company: string } }).before.company,
      editable.company,
    );
    await staleEditor.locator('[name="company"]').fill("Stale QA value");
    await staleEditor.locator('[name="reason"]').fill("Stale QA request");
    await staleEditor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await staleEditor.locator('p[role="alert"]').waitFor();
    assert.ok(
      (await staleEditor.locator('p[role="alert"]').innerText()).includes(
        "outra pessoa",
      ),
    );
    assert.equal(
      (await db.hsaGasEvent.findUniqueOrThrow({ where: { id: editable.id } }))
        .company,
      "Corrected QA company",
    );
    await stalePage.close();
    const waitCorrection = async () => {
      await page.waitForFunction((id: string) => {
        const el = document.querySelector(`[data-testid="edit-event-${id}"]`);
        return (
          (el?.querySelector('[name="reason"]') as HTMLInputElement)?.value ===
            "" &&
          el?.querySelector('p[role="status"]')?.textContent ===
            "Alterações guardadas."
        );
      }, editable.id);
    };
    await editor.locator('[name="result"]').selectOption("FAIL");
    await editor
      .locator('[name="reason"]')
      .fill("QA correction to detected leak");
    await editor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await waitCorrection();
    const detected = await db.hsaGasEvent.findUniqueOrThrow({
      where: { id: editable.id },
    });
    assert.ok(detected.incidentId);
    assert.equal(
      (
        await db.hsaIncident.findUniqueOrThrow({
          where: { id: detected.incidentId },
        })
      ).detectedAt.valueOf(),
      detected.occurredAt.valueOf(),
    );
    await editor.locator('[name="result"]').selectOption("PASS");
    await editor.locator('[name="reason"]').fill("QA correction to no leak");
    await editor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await waitCorrection();
    assert.equal(
      (await db.hsaGasEvent.findUniqueOrThrow({ where: { id: editable.id } }))
        .incidentId,
      null,
    );
    assert.equal(
      await db.hsaIncident.findUnique({ where: { id: detected.incidentId } }),
      null,
    );
    const origin = await db.hsaGasEvent.findFirstOrThrow({
      where: { circuitId: circuit.id, kind: "LEAK" },
    });
    const originEditor = page.getByTestId(`edit-event-${origin.id}`);
    await originEditor.locator("summary").click();
    await originEditor.locator('[name="occurredAt"]').fill("2026-11-08T10:00");
    await originEditor.locator('[name="reason"]').fill("Invalid chronology QA");
    await originEditor
      .getByRole("button", { name: "Guardar alterações", exact: true })
      .click();
    await originEditor.locator('p[role="alert"]').waitFor();
    assert.equal(
      (
        await db.hsaGasEvent.findUniqueOrThrow({ where: { id: origin.id } })
      ).occurredAt.valueOf(),
      origin.occurredAt.valueOf(),
    );
    assert.equal(
      await db.hsaAudit.count({
        where: { entityId: origin.id, action: "UPDATE" },
      }),
      0,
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
        path: `outputs/hsa-edit-${width}.png`,
        fullPage: true,
      });
    }
    const rawHtml = await (
      await context.request.get(`${base}/hsa/gases/${equipment.id}`)
    ).text();
    const tokenField = rawHtml.match(/name="(\$ACTION_ID_[^"]+)"/)?.[1];
    assert.ok(tokenField, "Server-rendered action identifier");
    for (const u of [operator, sgq, manager, coordinator]) {
      await signIn(u.id);
      await page.goto(`${base}/hsa`);
      assert.notEqual(new URL(page.url()).pathname, "/hsa");
      const r = await context.request.get(
        `${base}/api/hsa/ficheiros?template=not-real`,
      );
      assert.ok(!r.headers()["content-type"]?.includes("spreadsheetml"));
      if (u.id !== coordinator.id)
        await context.request.post(`${base}/hsa/gases/${equipment.id}`, {
          multipart: { [tokenField!]: "", equipmentId: equipment.id },
        });
      assert.equal(
        (
          await db.hsaEquipment.findUniqueOrThrow({
            where: { equipmentId: equipment.id },
          })
        ).containsGas,
        true,
      );
    }
    await signIn(admin.id);
    await page.goto(`${base}/hsa`);
    await page.getByRole("heading", { name: "HSA", exact: true }).waitFor();
    await signIn(hsa.id);
    await page.goto(`${base}/hsa/dados`);
    const productForm = page
      .locator("form")
      .filter({ has: page.locator('[name="maximumKg"]') });
    await productForm.locator('[name="name"]').fill(tag + " Chemical");
    await productForm.locator('[name="hazards"]').fill("H225; H319");
    await productForm.locator('[name="pictograms"]').fill("GHS02; GHS07");
    await productForm
      .getByRole("button", { name: "Guardar produto", exact: true })
      .click();
    await page.waitForLoadState("networkidle");
    await page.getByRole("status").waitFor();
    chemicalId = (
      await db.hsaChemical.findFirstOrThrow({
        where: { name: tag + " Chemical" },
      })
    ).id;
    const reportData = await hsaReportData("SEVESO", 2026);
    assert.equal(
      reportData.data.CHEMICALS.find((r) => r.name === tag + " Chemical")!
        .maximumTonnes,
      null,
    );
    assert.ok(
      reportData.missing.some((s) => s.includes(tag) && s.includes("máximo")),
    );
    const volume = await db.consumable.create({
      data: {
        name: tag + " volume",
        category: "QA",
        unit: "un",
        productType: "CHEMICAL_LIQUID",
        packageQuantity: 2,
        packageUnit: "L",
      },
    });
    stockIds.push(volume.id);
    const mass = await db.consumable.create({
      data: {
        name: tag + " mass",
        category: "QA",
        unit: "un",
        productType: "CHEMICAL_POWDER",
        packageQuantity: 2.5,
        packageUnit: "kg",
      },
    });
    stockIds.push(mass.id);
    await db.hsaChemical.update({
      where: { id: chemicalId },
      data: { consumableId: volume.id },
    });
    massChemicalId = (
      await db.hsaChemical.create({
        data: { name: tag + " mass", consumableId: mass.id },
      })
    ).id;
    await db.consumableMovement.createMany({
      data: [
        ...[3, 3, 3].map((quantity) => ({
          consumableId: volume.id,
          type: "ENTRADA_DIRETA",
          quantity,
          date: new Date("2026-01-15T12:00:00Z"),
        })),
        {
          consumableId: volume.id,
          type: "ENTRADA_INICIAL",
          quantity: 2,
          date: new Date("2026-01-01T00:00:00Z"),
        },
        {
          consumableId: volume.id,
          type: "ENTRADA_MANUAL",
          quantity: 999,
          date: new Date("2026-01-01T12:00:00Z"),
        },
        {
          consumableId: volume.id,
          type: "SAIDA",
          quantity: 5,
          date: new Date("2026-01-01T12:00:00Z"),
        },
        {
          consumableId: volume.id,
          type: "ENTRADA_DIRETA",
          quantity: 999,
          date: new Date("2025-12-31T23:59:59Z"),
        },
        {
          consumableId: mass.id,
          type: "ENTRADA_DIRETA",
          quantity: 3,
          date: new Date("2026-01-15T12:00:00Z"),
        },
      ],
    });
    const matrix = await hsaReportData("MATRIX", 2026);
    const v = matrix.data.CHEMICALS.find((r) => r.name === tag + " Chemical")!,
      m = matrix.data.CHEMICALS.find((r) => r.name === tag + " mass")!;
    assert.equal(v.quantity, 11);
    assert.equal(v.total, 22);
    assert.equal(v.measure, "Volume (L)");
    assert.equal(m.quantity, 3);
    assert.equal(m.total, 7.5);
    assert.equal(m.measure, "Peso (kg)");
    const gasReport = await hsaReportData("FGAS", 2026);
    assert.equal(
      gasReport.data.GASES.find((r) => r.equipment === tag)!.lostKg,
      null,
    );
    await db.hsaGasEvent.updateMany({
      where: { circuitId: circuit.id, kind: "LEAK" },
      data: { lostKg: 2, lossMethod: "ESTIMATED" },
    });
    await db.hsaGasEvent.updateMany({
      where: { circuitId: circuit.id, kind: "REPAIR" },
      data: { lostKg: 1, lossMethod: "MEASURED" },
    });
    assert.equal(
      (await hsaReportData("FGAS", 2026)).data.GASES.find(
        (r) => r.equipment === tag,
      )!.lostKg,
      1,
    );
    await db.user.updateMany({
      where: { id: { in: users } },
      data: { email: `${tag}@example.invalid` },
    });
    const deliveries: string[] = [];
    const mailer = async (_to: string, subject: string) => {
      deliveries.push(subject);
    };
    const alertOptions = { recipientIds: users, mailer };
    const alerts = await sendHsaAlerts(alertOptions);
    assert.equal(alerts.failed, 0);
    assert.equal(alerts.sent, 2);
    assert.equal(alerts.notifications, 2);
    const repeated = await sendHsaAlerts(alertOptions);
    assert.equal(repeated.sent, 0);
    assert.equal(repeated.notifications, 0);
    assert.equal(deliveries.length, 2);
    assert.equal(
      await db.notification.count({
        where: {
          userId: { in: [operator.id, sgq.id, manager.id, coordinator.id] },
        },
      }),
      0,
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([["QA official-shaped base"]]),
      "III. Inventário",
    );
    const parts = openHsaWorkbook(
      new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })),
    );
    parts["xl/media/qa.bin"] = randomBytes(1_200_000);
    const bytes = Buffer.from(zipSync(parts));
    await page.goto(`${base}/hsa/documentos`);
    if (!(await page.locator('[name="file"]').isVisible()))
      await page.getByText("Adicionar modelo base", { exact: true }).click();
    const upload = page
      .locator("form")
      .filter({ has: page.locator('[name="file"]') });
    await upload.locator('[name="name"]').fill(tag);
    await upload.locator('[name="version"]').fill("QA-1");
    await upload.locator('[name="kind"]').selectOption("SEVESO");
    await upload.locator('[name="file"]').setInputFiles({
      name: tag + ".xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: bytes,
    });
    await upload
      .getByRole("button", { name: "Guardar modelo", exact: true })
      .click();
    await page.waitForURL(/modelo=/);
    templateIds.push(new URL(page.url()).searchParams.get("modelo")!);
    const generate = page
      .locator("form")
      .filter({ has: page.locator('[name="coverage"]') });
    await generate.locator('[name="coverage"]').check();
    await generate.getByRole("button", { name: /^Gerar/ }).click();
    await page.waitForURL(/relatorio=/);
    const report = await db.hsaReport.findUniqueOrThrow({
      where: { id: new URL(page.url()).searchParams.get("relatorio")! },
    });
    assert.equal(report.status, "DRAFT");
    const downloaded = await context.request.get(
      `${base}/api/hsa/ficheiros?report=${report.id}`,
    );
    assert.equal(downloaded.status(), 200);
    assert.ok(
      XLSX.read(await downloaded.body()).SheetNames.includes("Validação HSA"),
    );
    for (const path of [
      "/hsa",
      "/hsa/dados",
      "/hsa/documentos",
      `/hsa/gases/${equipment.id}`,
    ]) {
      await page.goto(base + path);
      if (path.includes("/hsa/gases/")) {
        await page
          .getByText("Adicionar circuito independente", { exact: true })
          .click();
        await page
          .locator("form")
          .filter({ has: page.locator('[name="chargeKg"]') })
          .first()
          .locator('[name="gasPreset"]')
          .selectOption("R410A");
      }
      for (const width of [1440, 820, 390]) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 1000,
        });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth + 1,
          ),
          false,
          path + " at " + width,
        );
        await page.screenshot({
          path: `outputs/hsa-${path.includes("gases/") ? "circuit" : path.split("/").at(-1)}-${width}.png`,
          fullPage: true,
        });
      }
    }
    assert.equal((await page.content()).includes(tag + "-private"), false);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: HSA/Admin access; other profiles blocked including forged mutation; equipment flag, circuit, leak/repair/follow-up, failed detector check, unknown loss retained; chemical missing quantities; versioned model upload, report generation and authenticated download; desktop/tablet/mobile. No email sent.",
    );
  } finally {
    await browser.close();
    await db.hsaReport.deleteMany({ where: { createdById: { in: users } } });
    await db.hsaTemplate.deleteMany({ where: { createdById: { in: users } } });
    await db.hsaAudit.deleteMany({ where: { actorId: { in: users } } });
    await db.hsaGasEvent.deleteMany({
      where: { circuit: { profile: { equipmentId: equipment.id } } },
    });
    await db.hsaIncident.deleteMany({
      where: { circuit: { profile: { equipmentId: equipment.id } } },
    });
    await db.hsaCircuit.deleteMany({
      where: { profile: { equipmentId: equipment.id } },
    });
    await db.hsaEquipment.deleteMany({ where: { equipmentId: equipment.id } });
    await db.hsaLeakAlert.deleteMany({where:{equipmentId:equipment.id}});
    await db.equipment.delete({ where: { id: equipment.id } });
    if (chemicalId)
      await db.hsaChemical.deleteMany({
        where: { id: chemicalId, name: tag + " Chemical" },
      });
    if (massChemicalId)
      await db.hsaChemical.deleteMany({
        where: { id: massChemicalId, name: tag + " mass" },
      });
    await db.consumable.deleteMany({ where: { id: { in: stockIds } } });
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
