ALTER TABLE "ChildDevice"
ADD COLUMN "safeBrowserToken" TEXT;

CREATE UNIQUE INDEX "ChildDevice_safeBrowserToken_key"
ON "ChildDevice"("safeBrowserToken");

CREATE TABLE "ParentSession" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ParentSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ParentSession_sessionId_key"
ON "ParentSession"("sessionId");

CREATE INDEX "ParentSession_parentId_revokedAt_idx"
ON "ParentSession"("parentId", "revokedAt");

ALTER TABLE "ParentSession"
ADD CONSTRAINT "ParentSession_parentId_fkey"
FOREIGN KEY ("parentId") REFERENCES "Parent"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ParentDevice" (
    "id" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "hardwareId" TEXT NOT NULL,
    "deviceModel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParentDevice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ParentDevice_parentId_hardwareId_key"
ON "ParentDevice"("parentId", "hardwareId");

CREATE INDEX "ParentDevice_hardwareId_idx"
ON "ParentDevice"("hardwareId");

ALTER TABLE "ParentDevice"
ADD CONSTRAINT "ParentDevice_parentId_fkey"
FOREIGN KEY ("parentId") REFERENCES "Parent"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BindingCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "verifiedHardwareId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "childDeviceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BindingCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BindingCode_codeHash_key"
ON "BindingCode"("codeHash");

CREATE INDEX "BindingCode_parentId_status_idx"
ON "BindingCode"("parentId", "status");

CREATE INDEX "BindingCode_expiresAt_idx"
ON "BindingCode"("expiresAt");

ALTER TABLE "BindingCode"
ADD CONSTRAINT "BindingCode_parentId_fkey"
FOREIGN KEY ("parentId") REFERENCES "Parent"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "ParentSession" ("id", "sessionId", "parentId", "createdAt")
SELECT
    md5("Parent"."id" || ':' || "Parent"."activeSessionId"),
    "Parent"."activeSessionId",
    "Parent"."id",
    CURRENT_TIMESTAMP
FROM "Parent"
WHERE "Parent"."activeSessionId" IS NOT NULL
ON CONFLICT ("sessionId") DO NOTHING;

INSERT INTO "ParentDevice" ("id", "parentId", "hardwareId", "createdAt")
SELECT
    md5("Parent"."id" || ':' || "Parent"."activeDeviceId"),
    "Parent"."id",
    "Parent"."activeDeviceId",
    CURRENT_TIMESTAMP
FROM "Parent"
WHERE "Parent"."activeDeviceId" IS NOT NULL
  AND "Parent"."activeDeviceId" NOT LIKE 'web-%'
ON CONFLICT ("parentId", "hardwareId") DO NOTHING;

DELETE FROM "DeviceRegistry"
WHERE "role" = 'PARENT'
  AND "hardwareId" LIKE 'web-%'
  AND NOT EXISTS (
      SELECT 1
      FROM "ChildDevice"
      WHERE "ChildDevice"."hardwareId" = "DeviceRegistry"."hardwareId"
  );
