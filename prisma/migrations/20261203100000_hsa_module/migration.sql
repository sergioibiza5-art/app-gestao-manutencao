-- CreateTable
CREATE TABLE "HsaEquipment" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "containsGas" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HsaEquipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaCircuit" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "gas" TEXT NOT NULL,
    "annex" TEXT NOT NULL,
    "gwp" DECIMAL(14,4),
    "gwpSource" TEXT NOT NULL DEFAULT '',
    "chargeKg" DECIMAL(14,6) NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'REFRIGERATION',
    "hermetic" BOOLEAN NOT NULL DEFAULT false,
    "hermeticLabel" BOOLEAN NOT NULL DEFAULT false,
    "residential" BOOLEAN NOT NULL DEFAULT false,
    "detector" BOOLEAN NOT NULL DEFAULT false,
    "detectorTestAt" TIMESTAMP(3),
    "commissionedAt" TIMESTAMP(3) NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "confirmation" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HsaCircuit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaIncident" (
    "id" TEXT NOT NULL,
    "circuitId" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL,
    "repairedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HsaIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaGasEvent" (
    "id" TEXT NOT NULL,
    "circuitId" TEXT NOT NULL,
    "incidentId" TEXT,
    "kind" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "result" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "lostKg" DECIMAL(14,6),
    "lossMethod" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "recoveredKg" DECIMAL(14,6),
    "chargedKg" DECIMAL(14,6),
    "gasOrigin" TEXT NOT NULL DEFAULT 'NEW',
    "recoveryUse" TEXT NOT NULL DEFAULT '',
    "recoveryPlant" TEXT NOT NULL DEFAULT '',
    "technician" TEXT NOT NULL,
    "certificate" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "companyCertificate" TEXT NOT NULL DEFAULT '',
    "evidenceUrl" TEXT NOT NULL DEFAULT '',
    "operatingHours" DECIMAL(14,3),
    "createdById" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HsaGasEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaGasOpening" (
    "id" TEXT NOT NULL,
    "circuitId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "kg" DECIMAL(14,6) NOT NULL,
    "source" TEXT NOT NULL,

    CONSTRAINT "HsaGasOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaChemical" (
    "id" TEXT NOT NULL,
    "consumableId" TEXT,
    "name" TEXT NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "fdsDate" TIMESTAMP(3),
    "fdsUrl" TEXT NOT NULL DEFAULT '',
    "hazards" TEXT NOT NULL DEFAULT '',
    "pictograms" TEXT NOT NULL DEFAULT '',
    "ler" TEXT NOT NULL DEFAULT '',
    "physicalState" TEXT NOT NULL DEFAULT '',
    "storage" TEXT NOT NULL DEFAULT '',
    "densityKgL" DECIMAL(14,6),
    "maximumKg" DECIMAL(14,6),
    "designated" TEXT NOT NULL DEFAULT '',
    "categories" TEXT NOT NULL DEFAULT '',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HsaChemical_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaConsumption" (
    "id" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "quantity" DECIMAL(18,6) NOT NULL,
    "unit" TEXT NOT NULL,
    "cost" DECIMAL(18,2),
    "invoice" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HsaConsumption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaTemplate" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "mappings" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HsaTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaReport" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "missing" JSONB NOT NULL,
    "snapshot" JSONB NOT NULL,
    "fileName" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HsaReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HsaAudit" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HsaAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HsaEquipment_equipmentId_key" ON "HsaEquipment"("equipmentId");

-- CreateIndex
CREATE INDEX "HsaGasEvent_circuitId_occurredAt_idx" ON "HsaGasEvent"("circuitId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "HsaGasOpening_circuitId_year_key" ON "HsaGasOpening"("circuitId", "year");

-- CreateIndex
CREATE UNIQUE INDEX "HsaChemical_consumableId_key" ON "HsaChemical"("consumableId");

-- CreateIndex
CREATE UNIQUE INDEX "HsaConsumption_resource_month_key" ON "HsaConsumption"("resource", "month");

-- CreateIndex
CREATE INDEX "HsaReport_kind_year_idx" ON "HsaReport"("kind", "year");

-- CreateIndex
CREATE INDEX "HsaAudit_entity_entityId_createdAt_idx" ON "HsaAudit"("entity", "entityId", "createdAt");

-- AddForeignKey
ALTER TABLE "HsaEquipment" ADD CONSTRAINT "HsaEquipment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HsaCircuit" ADD CONSTRAINT "HsaCircuit_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "HsaEquipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HsaIncident" ADD CONSTRAINT "HsaIncident_circuitId_fkey" FOREIGN KEY ("circuitId") REFERENCES "HsaCircuit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HsaGasEvent" ADD CONSTRAINT "HsaGasEvent_circuitId_fkey" FOREIGN KEY ("circuitId") REFERENCES "HsaCircuit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HsaGasEvent" ADD CONSTRAINT "HsaGasEvent_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "HsaIncident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HsaGasOpening" ADD CONSTRAINT "HsaGasOpening_circuitId_fkey" FOREIGN KEY ("circuitId") REFERENCES "HsaCircuit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
