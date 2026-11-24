-- CreateTable
CREATE TABLE "ChildApp" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "appName" TEXT NOT NULL,
    "isSystemApp" BOOLEAN NOT NULL DEFAULT false,
    "isInstalled" BOOLEAN NOT NULL DEFAULT true,
    "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uninstalledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChildApp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChildApp_childDeviceId_isInstalled_idx" ON "ChildApp"("childDeviceId", "isInstalled");

-- CreateIndex
CREATE UNIQUE INDEX "ChildApp_childDeviceId_packageName_key" ON "ChildApp"("childDeviceId", "packageName");

-- AddForeignKey
ALTER TABLE "ChildApp" ADD CONSTRAINT "ChildApp_childDeviceId_fkey" FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
