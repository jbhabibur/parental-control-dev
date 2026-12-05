import fs from "fs";
import path from "path";
import crypto from "crypto";
import multer from "multer";

export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_CHAT_IMAGE_MIME_TYPES = [
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/gif",
];

export const CHAT_UPLOAD_ROOT = path.resolve("uploads/chat");
fs.mkdirSync(CHAT_UPLOAD_ROOT, { recursive: true });

const chatImageStorage = multer.diskStorage({
    destination: (req, _file, cb) => {
        const rawDeviceId = req.params?.childDeviceId || "common";
        const safeDeviceId = path.basename(String(rawDeviceId)) || "common";
        const deviceDir = path.join(CHAT_UPLOAD_ROOT, safeDeviceId);
        fs.mkdirSync(deviceDir, { recursive: true });
        cb(null, deviceDir);
    },
    filename: (_req, file, cb) => {
        const extMap = {
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/png": ".png",
            "image/webp": ".webp",
            "image/gif": ".gif",
        };
        const ext = extMap[file.mimetype] || path.extname(file.originalname) || ".jpg";
        const uniqueName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
        cb(null, uniqueName);
    },
});

const chatImageFileFilter = (_req, file, cb) => {
    if (!ALLOWED_CHAT_IMAGE_MIME_TYPES.includes(file.mimetype)) {
        return cb(new Error("Only JPEG, PNG, WEBP, and GIF images are allowed."));
    }
    return cb(null, true);
};

const baseChatImageUploader = multer({
    storage: chatImageStorage,
    limits: { fileSize: MAX_CHAT_IMAGE_BYTES },
    fileFilter: chatImageFileFilter,
}).single("image");

export const uploadChatImageMiddleware = (req, res, next) => {
    baseChatImageUploader(req, res, (err) => {
        if (!err) return next();

        if (err instanceof multer.MulterError) {
            if (err.code === "LIMIT_FILE_SIZE") {
                return res.status(400).json({
                    success: false,
                    message: "Image size exceeds the 5 MB limit.",
                });
            }
            return res.status(400).json({
                success: false,
                message: err.message || "Invalid multipart upload.",
            });
        }

        return res.status(400).json({
            success: false,
            message: err.message || "Image upload failed.",
        });
    });
};

export const buildLocalChatImageUrl = (req, childDeviceId, filename) => {
    const safeDeviceId = path.basename(String(childDeviceId || "common"));
    const relativePath = `/uploads/chat/${safeDeviceId}/${filename}`;
    const baseUrl =
        process.env.PUBLIC_BASE_URL ||
        process.env.APP_URL ||
        `${req.protocol}://${req.get("host")}`;
    return `${baseUrl.replace(/\/+$/, "")}${relativePath}`;
};

export const safeUnlinkLocalChatImage = (imageUrl) => {
    try {
        if (!imageUrl) return;
        const match = imageUrl.match(/\/uploads\/chat\/.+$/);
        if (!match) return;
        const relativeClean = match[0].replace(/^\/+/, "");
        const fullPath = path.resolve(relativeClean);
        if (fullPath.startsWith(CHAT_UPLOAD_ROOT) && fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
        }
    } catch (err) {
        console.warn("Failed to remove local chat image:", err.message);
    }
};