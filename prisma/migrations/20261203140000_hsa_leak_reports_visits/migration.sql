ALTER TABLE "HsaGasEvent"
ADD COLUMN "alertId" TEXT,
ADD COLUMN "chargedNewKg" DECIMAL(14,6),
ADD COLUMN "chargedReclaimedKg" DECIMAL(14,6),
ADD COLUMN "chargedRecycledKg" DECIMAL(14,6),
ADD COLUMN "searchPerformed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "serviceReference" TEXT NOT NULL DEFAULT '';

CREATE TABLE "HsaLeakAlert" (
  "id" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "reportedAt" TIMESTAMP(3) NOT NULL,
  "reportedById" TEXT NOT NULL,
  "reportedByName" TEXT NOT NULL,
  "location" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HsaLeakAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "HsaLeakAlert_equipmentId_reportedAt_idx" ON "HsaLeakAlert"("equipmentId", "reportedAt");
CREATE INDEX "HsaLeakAlert_status_idx" ON "HsaLeakAlert"("status");
CREATE INDEX "HsaGasEvent_alertId_idx" ON "HsaGasEvent"("alertId");
ALTER TABLE "HsaGasEvent" ADD CONSTRAINT "HsaGasEvent_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "HsaLeakAlert"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HsaLeakAlert" ADD CONSTRAINT "HsaLeakAlert_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
