import fs from "fs";
import jwt from "jsonwebtoken";
import env from "../config/dotenv.js";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import {
    MAX_CHAT_IMAGE_BYTES,
    buildLocalChatImageUrl,
    safeUnlinkLocalChatImage,
} from "../config/multer.js";
import {
    registerPushToken,
    sendChatPushNotification,
} from "../utils/push-notification.util.js";

const VALID_SENDER_ROLES = ["PARENT", "CHILD"];
const VALID_MESSAGE_TYPES = ["TEXT", "IMAGE", "TEXT_AND_IMAGE", "QUICK_REPLY"];

const getIoInstance = (req) => {
    try {
        return req.app.get("io") || getIO();
    } catch {
        return null;
    }
};

const emitToDeviceAndParent = (io, childDevice, eventName, payload) => {
    if (!io || !childDevice) return;
    const { id: childDeviceId, hardwareId, parentId } = childDevice;

    // Chain .to(room) so Socket.IO de-duplicates sockets across rooms
    // and works consistently across all Socket.IO v4 / adapter versions.
    const rooms = [`device:${childDeviceId}`];
    if (hardwareId) rooms.push(`child_${hardwareId}`);
    if (parentId) rooms.push(`parent:${parentId}`, `parent_${parentId}`);

    let emitter = io;
    for (const room of rooms) {
        emitter = emitter.to(room);
    }
    emitter.emit(eventName, payload);
};

const isReplyCurrentlyAllowed = (device) => {
    if (!device) return false;
    if (!device.allowChildReply) return false;
    if (device.replyDisabledUntil && new Date(device.replyDisabledUntil) > new Date()) {
        return false;
    }
    return true;
};

// GET /api/chat/:childDeviceId/messages
export const getChatMessages = async (req, res) => {
    try {
        const { childDeviceId } = req.params;
        const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 40));
        const before = typeof req.query.before === "string" ? req.query.before.trim() : "";
        const includeDeleted = req.query.includeDeleted === "true";

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: {
                id: true,
                parentId: true,
                allowChildReply: true,
                replyDisabledUntil: true,
                replyDisabledReason: true,
            },
        });

        if (!device) {
            return res.status(404).json({
                success: false,
                message: "Child device not found.",
            });
        }

        const where = {
            childDeviceId,
            ...(includeDeleted ? {} : { isDeleted: false }),
        };

        if (before) {
            const cursorMsg = await prisma.childChatMessage.findUnique({
                where: { id: before },
                select: { createdAt: true },
            });
            if (cursorMsg) {
                where.createdAt = { lt: cursorMsg.createdAt };
            }
        }

        const messages = await prisma.childChatMessage.findMany({
            where,
            take: limit,
            orderBy: { createdAt: "desc" },
            include: {
                replyTo: {
                    select: {
                        id: true,
                        senderRole: true,
                        messageType: true,
                        body: true,
                        imageUrl: true,
                        thumbnailUrl: true,
                        createdAt: true,
                    },
                },
            },
        });

        const orderedMessages = messages.reverse();

        return res.status(200).json({
            success: true,
            data: {
                messages: orderedMessages,
                chatPolicy: {
                    allowChildReply: device.allowChildReply,
                    isReplyAllowedNow: isReplyCurrentlyAllowed(device),
                    replyDisabledUntil: device.replyDisabledUntil,
                    replyDisabledReason: device.replyDisabledReason,
                },
            },
        });
    } catch (error) {
        console.error("Get chat messages error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch chat messages.",
            error: error.message,
        });
    }
};

// POST /api/chat/:childDeviceId/upload-image
export const uploadChatImage = async (req, res) => {
    try {
        const { childDeviceId } = req.params;

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: { id: true },
        });

        if (!device) {
            if (req.file?.path && fs.existsSync(req.file.path)) {
                fs.unlinkSync(req.file.path);
            }
            return res.status(404).json({
                success: false,
                message: "Child device not found.",
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "No image file provided. Use form field 'image'.",
            });
        }

        const localUrl = buildLocalChatImageUrl(req, childDeviceId, req.file.filename);

        return res.status(201).json({
            success: true,
            message: "Image saved locally.",
            data: {
                imageUrl: localUrl,
                thumbnailUrl: localUrl,
                relativePath: `/uploads/chat/${childDeviceId}/${req.file.filename}`,
                filename: req.file.filename,
                mimeType: req.file.mimetype,
                fileSize: req.file.size,
            },
        });
    } catch (error) {
        console.error("Upload chat image error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to save image locally.",
            error: error.message,
        });
    }
};

// POST /api/chat/:childDeviceId/messages
export const sendChatMessage = async (req, res) => {
    try {
        const { childDeviceId } = req.params;
        const senderRole =
            typeof req.body?.senderRole === "string" ? req.body.senderRole.trim().toUpperCase() : "";
        const rawType =
            typeof req.body?.messageType === "string" ? req.body.messageType.trim().toUpperCase() : "";
        const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";

        const uploadedImageUrl = req.file
            ? buildLocalChatImageUrl(req, childDeviceId, req.file.filename)
            : "";
        const imageUrl =
            uploadedImageUrl ||
            (typeof req.body?.imageUrl === "string" ? req.body.imageUrl.trim() : "");
        const thumbnailUrl =
            uploadedImageUrl ||
            (typeof req.body?.thumbnailUrl === "string" ? req.body.thumbnailUrl.trim() : "");

        const mimeType =
            req.file?.mimetype ||
            (typeof req.body?.mimeType === "string" ? req.body.mimeType.trim() : "");

        const rawFileSize = req.file?.size ?? req.body?.fileSize;
        const parsedFileSize = Number(rawFileSize);
        const fileSize =
            rawFileSize !== undefined && rawFileSize !== null && Number.isFinite(parsedFileSize)
                ? Math.max(0, Math.round(parsedFileSize))
                : null;

        const parsedWidth = Number(req.body?.width);
        const width =
            req.body?.width !== undefined && req.body?.width !== null && Number.isFinite(parsedWidth)
                ? Math.max(0, Math.round(parsedWidth))
                : null;

        const parsedHeight = Number(req.body?.height);
        const height =
            req.body?.height !== undefined && req.body?.height !== null && Number.isFinite(parsedHeight)
                ? Math.max(0, Math.round(parsedHeight))
                : null;

        const replyToId = typeof req.body?.replyToId === "string" ? req.body.replyToId.trim() : "";

        if (!VALID_SENDER_ROLES.includes(senderRole)) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "senderRole must be PARENT or CHILD.",
            });
        }

        let messageType = rawType;
        if (!messageType) {
            if (body && imageUrl) messageType = "TEXT_AND_IMAGE";
            else if (imageUrl) messageType = "IMAGE";
            else messageType = "TEXT";
        }

        if (!VALID_MESSAGE_TYPES.includes(messageType)) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "Invalid messageType.",
            });
        }

        if (messageType === "IMAGE" && !imageUrl) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "image file or imageUrl is required for IMAGE messages.",
            });
        }

        if (messageType === "TEXT_AND_IMAGE" && (!body || !imageUrl)) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "Both body and image/imageUrl are required for TEXT_AND_IMAGE messages.",
            });
        }

        if ((messageType === "TEXT" || messageType === "QUICK_REPLY") && !body) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "body is required for TEXT or QUICK_REPLY messages.",
            });
        }

        if (fileSize && fileSize > MAX_CHAT_IMAGE_BYTES) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(400).json({
                success: false,
                message: "Image size exceeds the 5 MB limit.",
            });
        }

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: {
                id: true,
                hardwareId: true,
                parentId: true,
                allowChildReply: true,
                replyDisabledUntil: true,
                replyDisabledReason: true,
            },
        });

        if (!device) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(404).json({
                success: false,
                message: "Child device not found.",
            });
        }

        // Server-side enforcement when child tries to send a message
        if (senderRole === "CHILD" && !isReplyCurrentlyAllowed(device)) {
            if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
            return res.status(403).json({
                success: false,
                code: "CHILD_REPLY_DISABLED",
                message:
                    device.replyDisabledReason ||
                    "Parent has disabled replies from this child device.",
                data: {
                    allowChildReply: device.allowChildReply,
                    replyDisabledUntil: device.replyDisabledUntil,
                },
            });
        }

        let validReplyToId = null;
        if (replyToId) {
            const parentMsg = await prisma.childChatMessage.findFirst({
                where: { id: replyToId, childDeviceId },
                select: { id: true },
            });
            if (!parentMsg) {
                if (uploadedImageUrl) safeUnlinkLocalChatImage(uploadedImageUrl);
                return res.status(400).json({
                    success: false,
                    message: "Referenced replyToId message does not exist in this chat.",
                });
            }
            validReplyToId = parentMsg.id;
        }

        const createdMessage = await prisma.childChatMessage.create({
            data: {
                childDeviceId,
                senderRole,
                messageType,
                body: body || null,
                imageUrl: imageUrl || null,
                thumbnailUrl: thumbnailUrl || imageUrl || null,
                mimeType: mimeType || (imageUrl ? "image/jpeg" : null),
                fileSize,
                width,
                height,
                replyToId: validReplyToId,
                deliveredAt: new Date(),
            },
            include: {
                replyTo: {
                    select: {
                        id: true,
                        senderRole: true,
                        messageType: true,
                        body: true,
                        imageUrl: true,
                        thumbnailUrl: true,
                        createdAt: true,
                    },
                },
            },
        });

        const io = getIoInstance(req);
        emitToDeviceAndParent(io, device, "chat:new_message", {
            childDeviceId,
            message: createdMessage,
        });

        // Heads-up push for when the receiver's app is in background / closed
        sendChatPushNotification(childDeviceId, createdMessage);

        return res.status(201).json({
            success: true,
            message: "Message sent successfully.",
            data: createdMessage,
        });
    } catch (error) {
        console.error("Send chat message error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to send message.",
            error: error.message,
        });
    }
};

// PATCH /api/chat/:childDeviceId/reply-policy
export const updateReplyPolicy = async (req, res) => {
    try {
        const { childDeviceId } = req.params;
        const { allowChildReply, replyDisabledUntil, replyDisabledReason } = req.body || {};

        if (typeof allowChildReply !== "boolean") {
            return res.status(400).json({
                success: false,
                message: "allowChildReply must be a boolean (true or false).",
            });
        }

        let parsedUntil = null;
        if (!allowChildReply && replyDisabledUntil) {
            const dateObj = new Date(replyDisabledUntil);
            if (Number.isNaN(dateObj.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid replyDisabledUntil date format.",
                });
            }
            parsedUntil = dateObj;
        }

        const updatedDevice = await prisma.childDevice.update({
            where: { id: childDeviceId },
            data: {
                allowChildReply,
                replyDisabledUntil: allowChildReply ? null : parsedUntil,
                replyDisabledReason: allowChildReply
                    ? null
                    : typeof replyDisabledReason === "string" && replyDisabledReason.trim()
                        ? replyDisabledReason.trim()
                        : "Replies are currently turned off by parent.",
            },
            select: {
                id: true,
                hardwareId: true,
                parentId: true,
                allowChildReply: true,
                replyDisabledUntil: true,
                replyDisabledReason: true,
            },
        });

        const policyPayload = {
            childDeviceId: updatedDevice.id,
            allowChildReply: updatedDevice.allowChildReply,
            isReplyAllowedNow: isReplyCurrentlyAllowed(updatedDevice),
            replyDisabledUntil: updatedDevice.replyDisabledUntil,
            replyDisabledReason: updatedDevice.replyDisabledReason,
        };

        const io = getIoInstance(req);
        emitToDeviceAndParent(io, updatedDevice, "chat:reply_policy_updated", policyPayload);

        return res.status(200).json({
            success: true,
            message: allowChildReply
                ? "Child reply enabled."
                : "Child reply disabled.",
            data: policyPayload,
        });
    } catch (error) {
        if (error.code === "P2025") {
            return res.status(404).json({
                success: false,
                message: "Child device not found.",
            });
        }
        console.error("Update reply policy error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update reply policy.",
            error: error.message,
        });
    }
};

// PATCH /api/chat/:childDeviceId/read
export const markMessagesAsRead = async (req, res) => {
    try {
        const { childDeviceId } = req.params;
        const readerRole =
            typeof req.body?.readerRole === "string" ? req.body.readerRole.trim().toUpperCase() : "";

        if (!VALID_SENDER_ROLES.includes(readerRole)) {
            return res.status(400).json({
                success: false,
                message: "readerRole must be PARENT or CHILD.",
            });
        }

        const targetSenderRole = readerRole === "PARENT" ? "CHILD" : "PARENT";
        const now = new Date();

        const updated = await prisma.childChatMessage.updateMany({
            where: {
                childDeviceId,
                senderRole: targetSenderRole,
                readAt: null,
                isDeleted: false,
            },
            data: {
                readAt: now,
            },
        });

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: { id: true, hardwareId: true, parentId: true },
        });

        const io = getIoInstance(req);
        emitToDeviceAndParent(io, device, "chat:messages_read", {
            childDeviceId,
            readerRole,
            readAt: now,
            updatedCount: updated.count,
        });

        return res.status(200).json({
            success: true,
            message: "Messages marked as read.",
            data: {
                updatedCount: updated.count,
                readAt: now,
            },
        });
    } catch (error) {
        console.error("Mark messages as read error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to mark messages as read.",
            error: error.message,
        });
    }
};

// DELETE /api/chat/:childDeviceId/messages/:messageId
export const deleteChatMessage = async (req, res) => {
    try {
        const { childDeviceId, messageId } = req.params;

        const existing = await prisma.childChatMessage.findFirst({
            where: { id: messageId, childDeviceId },
            select: { id: true, childDeviceId: true, imageUrl: true },
        });

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Message not found.",
            });
        }

        if (existing.imageUrl) {
            safeUnlinkLocalChatImage(existing.imageUrl);
        }

        const now = new Date();
        const deletedMsg = await prisma.childChatMessage.update({
            where: { id: messageId },
            data: {
                isDeleted: true,
                deletedAt: now,
                body: null,
                imageUrl: null,
                thumbnailUrl: null,
            },
        });

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: { id: true, hardwareId: true, parentId: true },
        });

        const io = getIoInstance(req);
        emitToDeviceAndParent(io, device, "chat:message_deleted", {
            childDeviceId,
            messageId,
            deletedAt: now,
        });

        return res.status(200).json({
            success: true,
            message: "Message deleted.",
            data: deletedMsg,
        });
    } catch (error) {
        console.error("Delete chat message error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete message.",
            error: error.message,
        });
    }
};

// POST /api/chat/push-token
export const saveChatPushToken = async (req, res) => {
    try {
        const role =
            typeof req.body?.role === "string" ? req.body.role.trim().toUpperCase() : "";
        const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";

        if (!token) {
            return res.status(400).json({ success: false, message: "FCM token is required." });
        }

        if (role === "PARENT") {
            const authHeader = req.headers?.authorization || "";
            const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
            if (!bearer) {
                return res.status(401).json({ success: false, message: "Parent auth token required." });
            }
            const decoded = jwt.verify(bearer, env.JWT_SECRET);
            const parentId = decoded?.id || decoded?.parentId || decoded?.sub;
            if (!parentId) {
                return res.status(401).json({ success: false, message: "Invalid parent token." });
            }
            await registerPushToken({ role: "PARENT", ownerId: parentId, token });
            return res.status(200).json({ success: true });
        }

        if (role === "CHILD") {
            const childDeviceId =
                typeof req.body?.childDeviceId === "string" ? req.body.childDeviceId.trim() : "";
            const hardwareId =
                typeof req.body?.hardwareId === "string" ? req.body.hardwareId.trim() : "";

            const device = await prisma.childDevice.findFirst({
                where: childDeviceId ? { id: childDeviceId } : { hardwareId },
                select: { id: true },
            });
            if (!device) {
                return res.status(404).json({ success: false, message: "Child device not found." });
            }
            await registerPushToken({ role: "CHILD", ownerId: device.id, token });
            return res.status(200).json({ success: true });
        }

        return res.status(400).json({ success: false, message: "role must be PARENT or CHILD." });
    } catch (error) {
        console.error("Save chat push token error:", error.message);
        return res.status(500).json({ success: false, message: "Failed to save push token." });
    }
};