-- CreateEnum
CREATE TYPE "RequestType" AS ENUM ('APP_INSTALL', 'APP_UNINSTALL', 'APP_ACCESS');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "ChildApp" ADD COLUMN     "isAllowed" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ChildDevice" ADD COLUMN     "allowAppInstall" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowUninstall" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "installUnlockUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PermissionRequest" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "type" "RequestType" NOT NULL,
    "packageName" TEXT,
    "appName" TEXT,
    "reason" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PermissionRequest_childDeviceId_status_idx" ON "PermissionRequest"("childDeviceId", "status");

-- AddForeignKey
ALTER TABLE "PermissionRequest" ADD CONSTRAINT "PermissionRequest_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
