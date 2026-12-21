ALTER TABLE "CalibrationLog" ADD COLUMN "nextDueDateManual" BOOLEAN NOT NULL DEFAULT false;
-- Preserve every existing recorded date (including deliberately missing dates).
UPDATE "CalibrationLog" SET "nextDueDateManual" = true;
