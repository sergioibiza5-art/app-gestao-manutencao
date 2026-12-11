CREATE TABLE "Department" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "nameKey" TEXT NOT NULL,
  "responsibleId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Department_nameKey_key" ON "Department"("nameKey");
CREATE INDEX "Department_responsibleId_idx" ON "Department"("responsibleId");
ALTER TABLE "User" ADD COLUMN "departmentId" TEXT, ADD COLUMN "attendanceCode" TEXT;
CREATE UNIQUE INDEX "User_attendanceCode_key" ON "User"("attendanceCode");
CREATE INDEX "User_departmentId_idx" ON "User"("departmentId");
ALTER TABLE "Department" ADD CONSTRAINT "Department_responsibleId_fkey" FOREIGN KEY ("responsibleId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
