ALTER TABLE "TimeBankProfile" ADD COLUMN "workSchedules" JSONB;
ALTER TABLE "AttendanceDay" ADD COLUMN "scheduleStart" TEXT,
  ADD COLUMN "scheduleEnd" TEXT,
  ADD COLUMN "scheduleOverride" BOOLEAN NOT NULL DEFAULT false;
