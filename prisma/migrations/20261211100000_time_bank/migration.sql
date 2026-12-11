CREATE TABLE "TimeBankProfile" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL UNIQUE REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "lunchMinutes" INTEGER, "openingThrough" TEXT, "openingMinutes" INTEGER,
 "revision" INTEGER NOT NULL DEFAULT 1, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "TimeBankProfile_lunch_check" CHECK ("lunchMinutes" IS NULL OR "lunchMinutes" IN (30,60)),
 CONSTRAINT "TimeBankProfile_opening_check" CHECK (("openingThrough" IS NULL) = ("openingMinutes" IS NULL))
);
CREATE TABLE "AttendanceUpload" (
 "id" TEXT PRIMARY KEY, "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'PREVIEW',
 "payload" JSONB NOT NULL, "summary" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "importedAt" TIMESTAMP(3)
);
CREATE INDEX "AttendanceUpload_actorId_createdAt_idx" ON "AttendanceUpload"("actorId","createdAt");
CREATE TABLE "AttendanceDay" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "day" TEXT NOT NULL, "raw" JSONB NOT NULL, "rawHash" TEXT NOT NULL, "sourceName" TEXT NOT NULL, "importId" TEXT NOT NULL,
 "intervals" JSONB NOT NULL, "kind" TEXT NOT NULL DEFAULT 'NORMAL', "morningOnly" BOOLEAN NOT NULL DEFAULT false,
 "lunchMinutes" INTEGER, "lunchAfter" INTEGER, "notes" TEXT NOT NULL DEFAULT '', "status" TEXT NOT NULL DEFAULT 'PENDING',
 "calculation" JSONB, "proposedMinutes" INTEGER, "approvedMinutes" INTEGER NOT NULL DEFAULT 0,
 "approvedAt" TIMESTAMP(3), "approvedById" TEXT, "approvedByName" TEXT, "revision" INTEGER NOT NULL DEFAULT 1,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE ("userId","day")
);
CREATE INDEX "AttendanceDay_day_status_idx" ON "AttendanceDay"("day","status");
CREATE TABLE "TimeBankMovement" (
 "id" TEXT PRIMARY KEY, "requestId" TEXT UNIQUE, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "dayId" TEXT REFERENCES "AttendanceDay"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "day" TEXT NOT NULL,
 "minutes" INTEGER NOT NULL, "kind" TEXT NOT NULL, "reason" TEXT NOT NULL, "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TimeBankMovement_userId_day_idx" ON "TimeBankMovement"("userId","day");
CREATE TABLE "TimeBankEvent" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "dayId" TEXT, "action" TEXT NOT NULL, "reason" TEXT NOT NULL,
 "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL, "before" JSONB, "after" JSONB,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TimeBankEvent_userId_createdAt_idx" ON "TimeBankEvent"("userId","createdAt");
