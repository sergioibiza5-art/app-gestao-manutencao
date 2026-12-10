ALTER TABLE "Equipment" ADD COLUMN "productionEnabled" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Equipment" AS e
SET "productionEnabled" = true
WHERE EXISTS (SELECT 1 FROM "ProductionBatch" AS b WHERE b."equipmentId" = e."id");
