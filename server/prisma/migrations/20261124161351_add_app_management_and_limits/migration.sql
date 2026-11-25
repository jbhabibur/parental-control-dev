-- CreateEnum
CREATE TYPE "LimitType" AS ENUM ('TOTAL_TIME', 'INDIVIDUAL_TIME', 'DOWNTIME');

-- CreateEnum
CREATE TYPE "DayPreset" AS ENUM ('EVERY_DAY', 'MON_TO_FRI', 'SAT_AND_SUN', 'CUSTOMIZE');

-- AlterTable
ALTER TABLE "ChildApp" ADD COLUMN     "isAlwaysAllowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isBlocked" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AppLimitRule" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "remark" TEXT,
    "limitType" "LimitType" NOT NULL DEFAULT 'TOTAL_TIME',
    "dayPreset" "DayPreset" NOT NULL DEFAULT 'EVERY_DAY',
    "customDays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "totalMinutes" INTEGER NOT NULL DEFAULT 60,
    "individualLimits" JSONB NOT NULL DEFAULT '{}',
    "downtimeStart" TEXT,
    "downtimeEnd" TEXT,
    "geofenceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "geofenceName" TEXT,
    "geofenceRadiusMeters" INTEGER NOT NULL DEFAULT 200,
    "targetPackages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppLimitRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppLimitRule_childDeviceId_isActive_idx" ON "AppLimitRule"("childDeviceId", "isActive");

-- AddForeignKey
ALTER TABLE "AppLimitRule" ADD CONSTRAINT "AppLimitRule_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
