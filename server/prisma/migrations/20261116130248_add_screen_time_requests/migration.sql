-- CreateEnum
CREATE TYPE "ScreenTimeRequestType" AS ENUM ('TOTAL_LIMIT_INCREASE', 'APP_LIMIT_INCREASE', 'TOTAL_LIMIT_UPDATE', 'APP_LIMIT_UPDATE');

-- CreateEnum
CREATE TYPE "ScreenTimeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "ScreenTimeRequest" (
    "id" UUID NOT NULL,
    "childId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "requestType" "ScreenTimeRequestType" NOT NULL,
    "status" "ScreenTimeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "appIdentifier" VARCHAR(255),
    "currentLimitMinutes" INTEGER,
    "requestedLimitMinutes" INTEGER NOT NULL,
    "reason" VARCHAR(500),
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ScreenTimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScreenTimeRequest_childId_status_idx" ON "ScreenTimeRequest"("childId", "status");

-- CreateIndex
CREATE INDEX "ScreenTimeRequest_deviceId_createdAt_idx" ON "ScreenTimeRequest"("deviceId", "createdAt");

-- CreateIndex
CREATE INDEX "ScreenTimeRequest_reviewedById_idx" ON "ScreenTimeRequest"("reviewedById");

-- AddForeignKey
ALTER TABLE "ScreenTimeRequest" ADD CONSTRAINT "ScreenTimeRequest_childId_fkey" FOREIGN KEY ("childId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenTimeRequest" ADD CONSTRAINT "ScreenTimeRequest_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenTimeRequest" ADD CONSTRAINT "ScreenTimeRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
