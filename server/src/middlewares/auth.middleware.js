import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";

// Middleware to verify Parent JWT and attach parent record to req.parent and req.user
export const protectParent = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No authentication token provided.",
      });
    }

    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const parentId = decoded.id || decoded.parentId;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Invalid token payload.",
      });
    }

    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        email: true,
        authProvider: true,
        activeSessionId: true,
      },
    });

    if (!parent) {
      return res.status(401).json({
        success: false,
        message: "Parent account not found or unauthorized.",
      });
    }

    if (!parent.activeSessionId || decoded.sid !== parent.activeSessionId) {
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "Signed in from another device. Your session has ended.",
      });
    }

    req.parent = {
      id: parent.id,
      email: parent.email,
      authProvider: parent.authProvider,
    };
    req.user = req.parent;
    req.sessionId = decoded.sid || null;
    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Session expired. Please sign in again.",
      });
    }

    return res.status(401).json({
      success: false,
      message: "Invalid authentication token.",
    });
  }
};
