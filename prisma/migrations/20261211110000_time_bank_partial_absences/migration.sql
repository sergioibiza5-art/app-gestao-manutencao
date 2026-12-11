ALTER TABLE "AttendanceDay" ADD COLUMN "justifiedMinutes" INTEGER;
ALTER TABLE "AttendanceDay" ADD CONSTRAINT "AttendanceDay_justifiedMinutes_check" CHECK ("justifiedMinutes" IS NULL OR "justifiedMinutes" BETWEEN 0 AND 480);
