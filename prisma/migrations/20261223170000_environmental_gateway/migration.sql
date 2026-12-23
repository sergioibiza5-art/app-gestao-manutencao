CREATE TABLE "EnvironmentalGateway" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "keyHash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true, "lastSeenAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "EnvironmentalGateway_keyHash_key" ON "EnvironmentalGateway"("keyHash");
CREATE TABLE "EnvironmentalGatewaySensor" (
  "id" TEXT NOT NULL PRIMARY KEY, "gatewayId" TEXT NOT NULL, "serial" TEXT NOT NULL, "name" TEXT NOT NULL,
  "zone" TEXT, "mappingHistory" TEXT NOT NULL DEFAULT '', "periodSeconds" INTEGER NOT NULL, "lastMeasurementAt" TIMESTAMP(3) NOT NULL, "values" JSONB NOT NULL,
  CONSTRAINT "EnvironmentalGatewaySensor_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "EnvironmentalGateway"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EnvironmentalGatewaySensor_gatewayId_serial_key" ON "EnvironmentalGatewaySensor"("gatewayId", "serial");
