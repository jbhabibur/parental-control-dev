CREATE TYPE "AdminRole" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'SUPPORT');
CREATE TYPE "ChatSenderRole" AS ENUM ('PARENT', 'CHILD');
CREATE TYPE "ChatMessageType" AS ENUM ('TEXT', 'IMAGE', 'TEXT_AND_IMAGE', 'QUICK_REPLY');

ALTER TABLE "ChildDevice"
ADD COLUMN "allowChildReply" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "replyDisabledReason" TEXT,
ADD COLUMN "replyDisabledUntil" TIMESTAMP(3);

CREATE TABLE "Admin" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "role" "AdminRole" NOT NULL DEFAULT 'ADMIN',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "avatarUrl" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Admin_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "details" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChildChatMessage" (
    "id" TEXT NOT NULL,
    "childDeviceId" TEXT NOT NULL,
    "senderRole" "ChatSenderRole" NOT NULL,
    "messageType" "ChatMessageType" NOT NULL DEFAULT 'TEXT',
    "body" TEXT,
    "imageUrl" TEXT,
    "thumbnailUrl" TEXT,
    "mimeType" TEXT,
    "fileSize" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "replyToId" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChildChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Admin_email_key" ON "Admin"("email");
CREATE INDEX "AdminAuditLog_adminId_createdAt_idx" ON "AdminAuditLog"("adminId", "createdAt");
CREATE INDEX "AdminAuditLog_targetType_targetId_idx" ON "AdminAuditLog"("targetType", "targetId");
CREATE INDEX "ChildChatMessage_childDeviceId_createdAt_idx" ON "ChildChatMessage"("childDeviceId", "createdAt");
CREATE INDEX "ChildChatMessage_childDeviceId_senderRole_readAt_idx" ON "ChildChatMessage"("childDeviceId", "senderRole", "readAt");

ALTER TABLE "AdminAuditLog"
ADD CONSTRAINT "AdminAuditLog_adminId_fkey"
FOREIGN KEY ("adminId") REFERENCES "Admin"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChildChatMessage"
ADD CONSTRAINT "ChildChatMessage_childDeviceId_fkey"
FOREIGN KEY ("childDeviceId") REFERENCES "ChildDevice"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChildChatMessage"
ADD CONSTRAINT "ChildChatMessage_replyToId_fkey"
FOREIGN KEY ("replyToId") REFERENCES "ChildChatMessage"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
