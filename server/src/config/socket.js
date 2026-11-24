import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import env from "./dotenv.js";
import { prisma } from "./database.js";

let ioInstance = null;

const initializeSocket = (httpServer) => {
  const io = new Server(httpServer, {
    transports: ["polling", "websocket"],

    cors: {
      origin(origin, callback) {
        if (!origin || env.CLIENT_ORIGINS.includes(origin)) {
          return callback(null, true);
        }

        return callback(new Error("Origin not allowed"));
      },
      credentials: true,
    },
  });

  /**
   * Authenticate both PARENT and CHILD socket connections.
   */
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.replace("Bearer ", "");

      if (!token || typeof token !== "string") {
        return next(new Error("Authentication token required"));
      }

      const decoded = jwt.verify(token, env.JWT_SECRET);

      if (!decoded.sub || !["PARENT", "CHILD"].includes(decoded.role)) {
        return next(new Error("Invalid authentication payload"));
      }

      // Verify user account (both PARENT and CHILD)
      const user = await prisma.user.findUnique({
        where: { id: decoded.sub },
        select: {
          id: true,
          role: true,
          status: true,
        },
      });

      if (!user || user.role !== decoded.role || user.status !== "ACTIVE") {
        return next(new Error("User account is inactive or invalid"));
      }

      // 1. PARENT Socket Validation
      if (user.role === "PARENT") {
        socket.data.user = {
          id: user.id,
          role: "PARENT",
        };

        console.log("[SOCKET DEBUG] Parent authentication successful:", {
          socketId: socket.id,
          parentId: user.id,
        });

        return next();
      }

      // 2. CHILD Socket Validation
      if (user.role === "CHILD") {
        if (!decoded.deviceId) {
          return next(new Error("Device ID missing in child token"));
        }

        const device = await prisma.device.findUnique({
          where: { id: decoded.deviceId },
          select: {
            id: true,
            childId: true,
            status: true,
          },
        });

        if (
          !device ||
          device.childId !== user.id ||
          device.status === "REMOVED"
        ) {
          return next(new Error("Device is inactive or unpaired"));
        }

        socket.data.user = {
          id: user.id,
          role: "CHILD",
        };

        socket.data.device = {
          id: device.id,
          childId: device.childId,
        };

        console.log("[SOCKET DEBUG] Child authentication successful:", {
          socketId: socket.id,
          childId: user.id,
          deviceId: device.id,
        });

        return next();
      }
    } catch (error) {
      if (error.name === "TokenExpiredError") {
        return next(new Error("Access token expired"));
      }

      if (error.name === "JsonWebTokenError") {
        return next(new Error("Invalid access token"));
      }

      console.error("[SOCKET DEBUG] Authentication failed:", error);
      return next(new Error("Socket authentication failed"));
    }
  });

  /**
   * Handle authenticated socket connections & room assignments.
   */
  io.on("connection", async (socket) => {
    const { user, device } = socket.data;
    let roomName = "";

    if (user.role === "PARENT") {
      roomName = `parent:${user.id}`;
      socket.join(roomName);

      console.log("======================================");
      console.log("[SOCKET DEBUG] PARENT CONNECTED");
      console.log("[SOCKET DEBUG] Socket ID:", socket.id);
      console.log("[SOCKET DEBUG] Parent ID:", user.id);
      console.log("[SOCKET DEBUG] Room Name:", roomName);
      console.log("======================================");

      // Send current bound children & their 1-to-1 devices immediately on connect
      try {
        const boundChildren = await prisma.user.findMany({
          where: {
            parentId: user.id,
            role: "CHILD",
            status: "ACTIVE",
          },
          select: {
            id: true,
            name: true,
            avatar: true,
            birthYear: true,
            birthMonth: true,
            device: {
              select: {
                id: true,
                deviceName: true,
                platform: true,
                status: true,
                lastSeenAt: true,
                consentAccepted: true,
                consentTimestamp: true,
              },
            },
          },
        });

        socket.emit("family:sync", {
          children: boundChildren,
        });
      } catch (err) {
        console.error(
          "[SOCKET DEBUG] Failed to sync family data:",
          err.message,
        );
      }
    } else if (user.role === "CHILD") {
      roomName = `device:${device.id}`;
      socket.join(roomName);

      console.log("======================================");
      console.log("[SOCKET DEBUG] CHILD CONNECTED");
      console.log("[SOCKET DEBUG] Socket ID:", socket.id);
      console.log("[SOCKET DEBUG] Child ID:", user.id);
      console.log("[SOCKET DEBUG] Device ID:", device.id);
      console.log("[SOCKET DEBUG] Room Name:", roomName);
      console.log(
        "[SOCKET DEBUG] Room Members:",
        io.sockets.adapter.rooms.get(roomName)?.size ?? 0,
      );
      console.log("======================================");

      // Mark device ACTIVE & emit bound Parent details to Child + status to Parent
      try {
        const deviceInfo = await prisma.device.update({
          where: { id: device.id },
          data: {
            status: "ACTIVE",
            lastSeenAt: new Date(),
          },
          select: {
            id: true,
            deviceName: true,
            child: {
              select: {
                id: true,
                name: true,
                parent: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                    phone: true, // Added phone support for parents registered via phone
                  },
                },
              },
            },
          },
        });

        if (deviceInfo?.child?.parent) {
          const parentContact =
            deviceInfo.child.parent.email || deviceInfo.child.parent.phone;
          const parentDisplayName = deviceInfo.child.parent.name
            ? `${deviceInfo.child.parent.name} (${parentContact})`
            : parentContact;

          // Notify Child Device about its bound Parent
          socket.emit("parent:bound", {
            bound: true,
            message: `Bound with parent ${parentDisplayName}`,
            parent: deviceInfo.child.parent,
            child: {
              id: deviceInfo.child.id,
              name: deviceInfo.child.name,
            },
            device: {
              id: deviceInfo.id,
              deviceName: deviceInfo.deviceName,
            },
          });

          // Notify Parent in real-time that Child's device is ONLINE
          io.to(`parent:${deviceInfo.child.parent.id}`).emit("device:status", {
            deviceId: deviceInfo.id,
            childId: deviceInfo.child.id,
            status: "ACTIVE",
            lastSeenAt: new Date().toISOString(),
          });
        }
      } catch (err) {
        console.error("[SOCKET DEBUG] Child connect sync error:", err.message);
      }
    }

    socket.on("disconnect", async (reason) => {
      console.log("======================================");
      console.log(`[SOCKET DEBUG] ${user.role} DISCONNECTED`);
      console.log("[SOCKET DEBUG] Socket ID:", socket.id);
      console.log("[SOCKET DEBUG] Room:", roomName);
      console.log("[SOCKET DEBUG] Reason:", reason);
      console.log("======================================");

      // Update child device status to OFFLINE & notify Parent
      if (user.role === "CHILD" && device?.id) {
        try {
          const deviceInfo = await prisma.device.update({
            where: { id: device.id },
            data: {
              status: "OFFLINE",
              lastSeenAt: new Date(),
            },
            select: {
              id: true,
              child: {
                select: {
                  id: true,
                  parentId: true,
                },
              },
            },
          });

          if (deviceInfo?.child?.parentId) {
            io.to(`parent:${deviceInfo.child.parentId}`).emit("device:status", {
              deviceId: deviceInfo.id,
              childId: deviceInfo.child.id,
              status: "OFFLINE",
              lastSeenAt: new Date().toISOString(),
            });
          }
        } catch (err) {
          console.error(
            "[SOCKET DEBUG] Child disconnect sync error:",
            err.message,
          );
        }
      }
    });
  });

  ioInstance = io;
  return io;
};

/**
 * Access the initialized Socket.io instance in controllers/services.
 */
export const getIO = () => {
  if (!ioInstance) {
    throw new Error("Socket.io has not been initialized!");
  }
  return ioInstance;
};

export default initializeSocket;
