/*
  Warnings:

  - A unique constraint covering the columns `[childDeviceId,packageName,startTime]` on the table `AppUsageSession` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "AppUsageSession_childDeviceId_packageName_startTime_key" ON "AppUsageSession"("childDeviceId", "packageName", "startTime");
