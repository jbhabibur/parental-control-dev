import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";

export async function requireActiveParentSession(req, res, next) {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token is required",
            });
        }

        const token = authHeader.split(" ")[1];
        const payload = jwt.verify(token, process.env.JWT_SECRET);

        const parentId = payload.id || payload.parentId || payload.sub;
        const sessionId = payload.sid || payload.sessionId;

        if (payload.role !== "PARENT" || !parentId || !sessionId) {
            return res.status(401).json({
                success: false,
                message: "Invalid parent session token",
            });
        }

        const parent = await prisma.parent.findUnique({
            where: { id: parentId },
            select: {
                id: true,
                email: true,
                name: true,
                activeSessionId: true,
                activeDeviceId: true,
            },
        });

        // Enforce single active session across all parent devices
        if (!parent || !parent.activeSessionId || parent.activeSessionId !== sessionId) {
            return res.status(401).json({
                success: false,
                code: "SESSION_EXPIRED",
                message: "You have been logged out because your account signed in on another device.",
            });
        }

        req.parent = parent;
        req.user = parent;
        req.sessionId = sessionId;
        return next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired session",
        });
    }
}