/*
  Warnings:

  - A unique constraint covering the columns `[sessionToken]` on the table `ChildDevice` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[fcmToken]` on the table `Parent` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "AppLimitRule" ADD COLUMN     "geofenceLatitude" DOUBLE PRECISION,
ADD COLUMN     "geofenceLongitude" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "ChildApp" ADD COLUMN     "appIconUrl" TEXT;

-- AlterTable
ALTER TABLE "ChildDevice" ADD COLUMN     "batteryLevel" INTEGER,
ADD COLUMN     "isLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastLatitude" DOUBLE PRECISION,
ADD COLUMN     "lastLongitude" DOUBLE PRECISION,
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3),
ADD COLUMN     "osVersion" TEXT,
ADD COLUMN     "sessionToken" TEXT;

-- AlterTable
ALTER TABLE "Parent" ADD COLUMN     "fcmToken" TEXT,
ADD COLUMN     "name" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ChildDevice_sessionToken_key" ON "ChildDevice"("sessionToken");

-- CreateIndex
CREATE UNIQUE INDEX "Parent_fcmToken_key" ON "Parent"("fcmToken");
