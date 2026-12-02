/*
  Warnings:

  - You are about to drop the column `isAllowed` on the `ChildApp` table. All the data in the column will be lost.
  - You are about to drop the `BindingCode` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "SafeBrowsingAction" AS ENUM ('ALLOWED', 'BLOCKED', 'FLAGGED');

-- CreateEnum
CREATE TYPE "WebsiteRuleType" AS ENUM ('BLOCK', 'ALLOW');

-- CreateEnum
CREATE TYPE "ApprovalType" AS ENUM ('TEMPORARY', 'PERMANENT');

-- CreateEnum
CREATE TYPE "AppManagementMode" AS ENUM ('ALLOW_ALL', 'APPROVAL_REQUIRED', 'BLOCK_ALL');

-- CreateEnum
CREATE TYPE "RemoteMediaType" AS ENUM ('REMOTE_CAMERA', 'SCREEN_MIRRORING', 'ONE_WAY_AUDIO');

-- CreateEnum
CREATE TYPE "RemoteMediaStatus" AS ENUM ('REQUESTED', 'ACTIVE', 'ENDED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RequestStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "RequestStatus" ADD VALUE 'COMPLETED';

-- AlterEnum
ALTER TYPE "RequestType" ADD VALUE 'WEBSITE_ACCESS';

-- DropForeignKey
ALTER TABLE "BindingCode" DROP CONSTRAINT "BindingCode_parentId_fkey";

-- AlterTable
ALTER TABLE "AppLimitRule" ADD COLUMN     "geofenceAddress" TEXT,
ADD COLUMN     "geofenceMapUrl" TEXT;

-- AlterTable
ALTER TABLE "ChildApp" DROP COLUMN "isAllowed",
ADD COLUMN     "isEmergencyApp" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "temporaryUnlockUntil" TIMESTAMP(3),
ADD COLUMN     "uninstallUnlockUntil" TIMESTAMP(3),
ALTER COLUMN "isBlocked" SET DEFAULT true;

-- AlterTable
ALTER TABLE "ChildDevice" ADD COLUMN     "boundAt" TIMESTAMP(3),
ADD COLUMN     "installMode" "AppManagementMode" NOT NULL DEFAULT 'BLOCK_ALL',
ADD COLUMN     "isBound" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isCharging" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isDeviceOwner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isInternetBlocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lockPin" TEXT,
ADD COLUMN     "networkType" TEXT,
ADD COLUMN     "permissionsGranted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "preventGalleryDelete" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "uninstallMode" "AppManagementMode" NOT NULL DEFAULT 'BLOCK_ALL';

-- AlterTable
ALTER TABLE "Parent" ADD COLUMN     "activeDeviceId" TEXT,
ADD COLUMN     "activeSessionId" TEXT,
ADD COLUMN     "lastLoginAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PermissionRequest" ADD COLUMN     "approvalType" "ApprovalType",
ADD COLUMN     "approvedDurationMinutes" INTEGER,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "parentNote" TEXT,
ADD COLUMN     "respondedAt" TIMESTAMP(3);

-- DropTable
DROP TABLE "BindingCode";

-- CreateTable
CREATE TABLE "SafeBrowsingConfig" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "safeSearchEnabled" BOOLEAN NOT NULL DEFAULT true,
    "blockAdult" BOOLEAN NOT NULL DEFAULT true,
    "blockGambling" BOOLEAN NOT NULL DEFAULT true,
    "blockMalware" BOOLEAN NOT NULL DEFAULT true,
    "blockPhishing" BOOLEAN NOT NULL DEFAULT true,
    "blockSocialMedia" BOOLEAN NOT NULL DEFAULT false,
    "externalBrowserProtection" BOOLEAN NOT NULL DEFAULT true,
    "blockExternalBrowsers" BOOLEAN NOT NULL DEFAULT false,
    "blockIncognitoAndDoh" BOOLEAN NOT NULL DEFAULT true,
    "blockVpnsAndProxies" BOOLEAN NOT NULL DEFAULT true,
    "dnsProvider" TEXT NOT NULL DEFAULT 'POWERDNS_DOH',
    "dohEndpoint" TEXT,
    "dotHostname" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SafeBrowsingConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteRule" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "ruleType" "WebsiteRuleType" NOT NULL DEFAULT 'BLOCK',
    "category" TEXT DEFAULT 'CUSTOM',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebsiteRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrowsingHistory" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "title" TEXT,
    "browserApp" TEXT NOT NULL DEFAULT 'com.safebrowser',
    "action" "SafeBrowsingAction" NOT NULL DEFAULT 'ALLOWED',
    "category" TEXT,
    "blockReason" TEXT,
    "visitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrowsingHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChildGalleryPhoto" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL DEFAULT 'IMAGE',
    "mimeType" TEXT NOT NULL DEFAULT 'image/jpeg',
    "filename" TEXT NOT NULL,
    "takenAt" BIGINT NOT NULL DEFAULT 0,
    "width" INTEGER NOT NULL DEFAULT 0,
    "height" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "fileSize" INTEGER NOT NULL DEFAULT 0,
    "thumbnailBase64" TEXT NOT NULL,
    "highResBase64" TEXT,
    "filePath" TEXT,
    "pendingDelete" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChildGalleryPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeofencePlace" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" INTEGER NOT NULL DEFAULT 200,
    "mapUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeofencePlace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RemoteMediaSession" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "type" "RemoteMediaType" NOT NULL,
    "cameraFacing" TEXT NOT NULL DEFAULT 'BACK',
    "status" "RemoteMediaStatus" NOT NULL DEFAULT 'REQUESTED',
    "framesCount" INTEGER NOT NULL DEFAULT 0,
    "lastSnapshotBase64" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteMediaSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChildNotificationLog" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "appName" TEXT NOT NULL,
    "title" TEXT,
    "text" TEXT,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChildNotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChildCallLog" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "phoneNumber" TEXT NOT NULL,
    "contactName" TEXT,
    "callType" TEXT NOT NULL DEFAULT 'INCOMING',
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "calledAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChildCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChildSmsLog" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "contactName" TEXT,
    "body" TEXT NOT NULL,
    "smsType" TEXT NOT NULL DEFAULT 'INBOX',
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChildSmsLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SafeBrowsingConfig_childDeviceId_key" ON "SafeBrowsingConfig"("childDeviceId");

-- CreateIndex
CREATE INDEX "WebsiteRule_childDeviceId_ruleType_isActive_idx" ON "WebsiteRule"("childDeviceId", "ruleType", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "WebsiteRule_childDeviceId_domain_key" ON "WebsiteRule"("childDeviceId", "domain");

-- CreateIndex
CREATE INDEX "BrowsingHistory_childDeviceId_visitedAt_idx" ON "BrowsingHistory"("childDeviceId", "visitedAt");

-- CreateIndex
CREATE INDEX "BrowsingHistory_childDeviceId_action_idx" ON "BrowsingHistory"("childDeviceId", "action");

-- CreateIndex
CREATE INDEX "ChildGalleryPhoto_childDeviceId_deletedAt_takenAt_idx" ON "ChildGalleryPhoto"("childDeviceId", "deletedAt", "takenAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChildGalleryPhoto_childDeviceId_mediaId_key" ON "ChildGalleryPhoto"("childDeviceId", "mediaId");

-- CreateIndex
CREATE INDEX "GeofencePlace_childDeviceId_createdAt_idx" ON "GeofencePlace"("childDeviceId", "createdAt");

-- CreateIndex
CREATE INDEX "RemoteMediaSession_childDeviceId_type_createdAt_idx" ON "RemoteMediaSession"("childDeviceId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "RemoteMediaSession_parentId_createdAt_idx" ON "RemoteMediaSession"("parentId", "createdAt");

-- CreateIndex
CREATE INDEX "ChildNotificationLog_childDeviceId_postedAt_idx" ON "ChildNotificationLog"("childDeviceId", "postedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChildNotificationLog_childDeviceId_packageName_postedAt_key" ON "ChildNotificationLog"("childDeviceId", "packageName", "postedAt");

-- CreateIndex
CREATE INDEX "ChildCallLog_childDeviceId_calledAt_idx" ON "ChildCallLog"("childDeviceId", "calledAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChildCallLog_childDeviceId_phoneNumber_calledAt_key" ON "ChildCallLog"("childDeviceId", "phoneNumber", "calledAt");

-- CreateIndex
CREATE INDEX "ChildSmsLog_childDeviceId_receivedAt_idx" ON "ChildSmsLog"("childDeviceId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChildSmsLog_childDeviceId_address_receivedAt_key" ON "ChildSmsLog"("childDeviceId", "address", "receivedAt");

-- CreateIndex
CREATE INDEX "PermissionRequest_childDeviceId_packageName_status_idx" ON "PermissionRequest"("childDeviceId", "packageName", "status");

-- AddForeignKey
ALTER TABLE "SafeBrowsingConfig" ADD CONSTRAINT "SafeBrowsingConfig_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebsiteRule" ADD CONSTRAINT "WebsiteRule_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrowsingHistory" ADD CONSTRAINT "BrowsingHistory_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChildGalleryPhoto" ADD CONSTRAINT "ChildGalleryPhoto_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeofencePlace" ADD CONSTRAINT "GeofencePlace_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteMediaSession" ADD CONSTRAINT "RemoteMediaSession_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChildNotificationLog" ADD CONSTRAINT "ChildNotificationLog_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChildCallLog" ADD CONSTRAINT "ChildCallLog_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChildSmsLog" ADD CONSTRAINT "ChildSmsLog_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
