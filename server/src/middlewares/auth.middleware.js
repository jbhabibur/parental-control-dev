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

    const parentId = decoded.id || decoded.parentId || decoded.sub;
    const sessionId = decoded.sid || decoded.sessionId;

    if (decoded.role !== "PARENT" || !parentId || !sessionId) {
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

    const session = await prisma.parentSession.findUnique({
      where: { sessionId },
      select: { parentId: true, revokedAt: true },
    });

    const isLegacySession = !session && parent.activeSessionId === sessionId;
    if (
      (session && (session.parentId !== parent.id || session.revokedAt)) ||
      (!session && !isLegacySession)
    ) {
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "This parent session has ended. Please sign in again.",
      });
    }

    req.parent = {
      id: parent.id,
      email: parent.email,
      authProvider: parent.authProvider,
    };
    req.user = req.parent;
    req.sessionId = sessionId;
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
