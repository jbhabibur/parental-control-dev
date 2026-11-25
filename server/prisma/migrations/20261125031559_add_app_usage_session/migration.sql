-- CreateTable
CREATE TABLE "AppUsageSession" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppUsageSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppUsageSession_childDeviceId_packageName_date_idx" ON "AppUsageSession"("childDeviceId", "packageName", "date");

-- AddForeignKey
ALTER TABLE "AppUsageSession" ADD CONSTRAINT "AppUsageSession_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
