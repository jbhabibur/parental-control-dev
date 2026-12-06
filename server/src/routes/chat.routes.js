import express from "express";
import { uploadChatImageMiddleware } from "../config/multer.js";
import {
    getChatMessages,
    uploadChatImage,
    sendChatMessage,
    updateReplyPolicy,
    markMessagesAsRead,
    deleteChatMessage,
    saveChatPushToken,
} from "../controllers/chat.controller.js";

const router = express.Router();

// Register FCM token over HTTP (reliable even if socket is disconnected)
router.post("/push-token", saveChatPushToken);

// Chat history & reply policy status
router.get("/:childDeviceId/messages", getChatMessages);

// Upload image locally to uploads/chat/:childDeviceId
router.post("/:childDeviceId/upload-image", uploadChatImageMiddleware, uploadChatImage);

// Send TEXT / IMAGE / TEXT_AND_IMAGE / QUICK_REPLY message (supports image file or imageUrl)
router.post("/:childDeviceId/messages", uploadChatImageMiddleware, sendChatMessage);

// Enable / disable child replies (supports temporary replyDisabledUntil)
router.patch("/:childDeviceId/reply-policy", updateReplyPolicy);

// Mark incoming messages as read
router.patch("/:childDeviceId/read", markMessagesAsRead);

// Soft-delete a message
router.delete("/:childDeviceId/messages/:messageId", deleteChatMessage);

export default router;