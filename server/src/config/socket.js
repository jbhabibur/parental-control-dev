import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import env from "./dotenv.js";
import { prisma } from "./database.js";

let ioInstance = null;

// Prevents concurrent overlapping app sync transactions for the same device
const activeDeviceSyncs = new Set();

/**
 * Helper to get YYYY-MM-DD string in local server/device time
 */
const getTodayIsoDate = () => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

/**
 * Formats a child device record with structured installed/uninstalled app lists.
 */
const formatDevicePayload = (device) => {
  const apps = Array.isArray(device.apps) ? device.apps : [];
  const installedApps = apps.filter((app) => app.isInstalled);
  const uninstalledApps = apps
    .filter((app) => !app.isInstalled && !app.isSystemApp)
    .sort((a, b) => {
      const timeA = a.uninstalledAt ? new Date(a.uninstalledAt).getTime() : 0;
      const timeB = b.uninstalledAt ? new Date(b.uninstalledAt).getTime() : 0;
      return timeB - timeA;
    });

  // Aggregate today's usage minutes per packageName for quick dashboard overview
  const todayUsageByPackage = {};
  if (Array.isArray(device.usageSessions)) {
    for (const session of device.usageSessions) {
      todayUsageByPackage[session.packageName] =
        (todayUsageByPackage[session.packageName] || 0) +
        session.durationMinutes;
    }
  }

  const {
    apps: _omitted,
    usageSessions: _omittedUsage,
    ...deviceMeta
  } = device;

  return {
    ...deviceMeta,
    appSummary: {
      total: apps.length,
      installed: installedApps.length,
      uninstalled: uninstalledApps.length,
    },
    installedApps,
    uninstalledApps,
    todayUsageByPackage,
  };
};

/**
 * Initializes and configures the Socket.IO server on the given HTTP server.
 */
const initializeSocket = (httpServer) => {
  const io = new Server(httpServer, {
    transports: ["polling", "websocket"],
    pingTimeout: 20000,
    pingInterval: 25000,
    cors: {
      origin(origin, callback) {
        if (
          !origin ||
          !env.CLIENT_ORIGINS ||
          env.CLIENT_ORIGINS.includes("*") ||
          env.CLIENT_ORIGINS.includes(origin)
        ) {
          return callback(null, true);
        }

        console.warn("[SOCKET] Blocked by CORS origin:", origin);
        return callback(new Error("Origin not allowed"));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Low-level Engine.IO transport/handshake error logging
  io.engine.on("connection_error", (err) => {
    console.error("[SOCKET ENGINE ERROR]:", {
      code: err.code,
      message: err.message,
      context: err.context,
    });
  });

  // ==========================================
  // 1. AUTHENTICATION MIDDLEWARE
  // ==========================================
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.replace("Bearer ", "");
      const role = socket.handshake.auth?.role;
      const hardwareId = socket.handshake.auth?.hardwareId;

      // A. Parent Authentication (JWT)
      if (token && typeof token === "string" && role !== "CHILD") {
        const decoded = jwt.verify(token, env.JWT_SECRET);
        const parentId = decoded.id || decoded.parentId || decoded.sub;

        if (!parentId) {
          return next(new Error("Invalid parent token payload"));
        }

        const parent = await prisma.parent.findUnique({
          where: { id: parentId },
          select: { id: true, email: true },
        });

        if (!parent) {
          return next(new Error("Parent account not found"));
        }

        socket.data.role = "PARENT";
        socket.data.parent = parent;
        return next();
      }

      // B. Child Authentication (Hardware ID)
      if (role === "CHILD" || hardwareId) {
        if (!hardwareId || typeof hardwareId !== "string") {
          return next(new Error("hardwareId is required for child connection"));
        }

        const childDevice = await prisma.childDevice.findUnique({
          where: { hardwareId },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            parentId: true,
          },
        });

        if (!childDevice) {
          return next(new Error("Child device is not bound to any parent"));
        }

        socket.data.role = "CHILD";
        socket.data.device = childDevice;
        return next();
      }

      return next(new Error("Authentication credentials required"));
    } catch (error) {
      if (error.name === "TokenExpiredError") {
        return next(new Error("Access token expired"));
      }
      if (error.name === "JsonWebTokenError") {
        return next(new Error("Invalid access token"));
      }

      console.error("[SOCKET] Authentication error:", error);
      return next(new Error("Socket authentication failed"));
    }
  });

  // ==========================================
  // 2. CONNECTION & REAL-TIME EVENT HANDLERS
  // ==========================================
  io.on("connection", async (socket) => {
    const { role, parent, device } = socket.data;
    let roomName = "";

    // ------------------------------------------
    // A. PARENT SOCKET FLOW
    // ------------------------------------------
    if (role === "PARENT" && parent) {
      roomName = `parent:${parent.id}`;
      socket.join(roomName);
      console.log(`[SOCKET] Parent connected -> ${roomName} (${socket.id})`);

      try {
        const todayDate = getTodayIsoDate();
        const rawDevices = await prisma.childDevice.findMany({
          where: { parentId: parent.id },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            isActive: true,
            createdAt: true,
            apps: {
              select: {
                id: true,
                packageName: true,
                appName: true,
                isSystemApp: true,
                isInstalled: true,
                isBlocked: true,
                isAlwaysAllowed: true,
                installedAt: true,
                uninstalledAt: true,
              },
              orderBy: { appName: "asc" },
            },
            appLimitRules: {
              where: { isActive: true },
              orderBy: { createdAt: "desc" },
            },
            usageSessions: {
              where: { date: todayDate },
              select: {
                packageName: true,
                durationMinutes: true,
              },
            },
          },
        });

        const devices = rawDevices.map(formatDevicePayload);
        socket.emit("family:sync", { devices });
      } catch (err) {
        console.error("[SOCKET] Failed initial family:sync:", err.message);
      }

      // 1. Update Blocked Apps in Real-Time
      socket.on(
        "parent:update_blocked_apps",
        async ({ deviceId, blockedPackages }) => {
          try {
            if (!deviceId || !Array.isArray(blockedPackages)) return;

            const ownedDevice = await prisma.childDevice.findFirst({
              where: { id: deviceId, parentId: parent.id },
              select: { id: true, hardwareId: true },
            });
            if (!ownedDevice) return;

            await prisma.$transaction([
              prisma.childApp.updateMany({
                where: { childDeviceId: ownedDevice.id },
                data: { isBlocked: false },
              }),
              ...(blockedPackages.length > 0
                ? [
                    prisma.childApp.updateMany({
                      where: {
                        childDeviceId: ownedDevice.id,
                        packageName: { in: blockedPackages },
                      },
                      data: {
                        isBlocked: true,
                        isAlwaysAllowed: false,
                      },
                    }),
                  ]
                : []),
            ]);

            io.to(`device:${ownedDevice.id}`).emit("child:rules_updated", {
              type: "BLOCKED_APPS",
              blockedPackages,
            });

            console.log(
              `[SOCKET] Updated blocked apps (${blockedPackages.length}) for device:${ownedDevice.id}`,
            );
          } catch (err) {
            console.error(
              "[SOCKET] parent:update_blocked_apps error:",
              err.message,
            );
          }
        },
      );

      // 2. Update Always Allowed Apps in Real-Time
      socket.on(
        "parent:update_allowed_apps",
        async ({ deviceId, allowedPackages }) => {
          try {
            if (!deviceId || !Array.isArray(allowedPackages)) return;

            const ownedDevice = await prisma.childDevice.findFirst({
              where: { id: deviceId, parentId: parent.id },
              select: { id: true, hardwareId: true },
            });
            if (!ownedDevice) return;

            await prisma.$transaction([
              prisma.childApp.updateMany({
                where: { childDeviceId: ownedDevice.id },
                data: { isAlwaysAllowed: false },
              }),
              ...(allowedPackages.length > 0
                ? [
                    prisma.childApp.updateMany({
                      where: {
                        childDeviceId: ownedDevice.id,
                        packageName: { in: allowedPackages },
                      },
                      data: {
                        isAlwaysAllowed: true,
                        isBlocked: false,
                      },
                    }),
                  ]
                : []),
            ]);

            io.to(`device:${ownedDevice.id}`).emit("child:rules_updated", {
              type: "ALLOWED_APPS",
              allowedPackages,
            });

            console.log(
              `[SOCKET] Updated always-allowed apps (${allowedPackages.length}) for device:${ownedDevice.id}`,
            );
          } catch (err) {
            console.error(
              "[SOCKET] parent:update_allowed_apps error:",
              err.message,
            );
          }
        },
      );

      // 3. Create or Update App Time Limit / Downtime / Geofence Rule
      socket.on("parent:save_app_limits", async ({ deviceId, rule }) => {
        try {
          if (!deviceId || !rule) return;

          const ownedDevice = await prisma.childDevice.findFirst({
            where: { id: deviceId, parentId: parent.id },
            select: { id: true, hardwareId: true },
          });
          if (!ownedDevice) return;

          const targetPackages = Array.isArray(rule.targetPackages)
            ? rule.targetPackages
            : Array.isArray(rule.apps)
              ? rule.apps.map((a) => a.packageName).filter(Boolean)
              : [];

          const ruleData = {
            childDeviceId: ownedDevice.id,
            remark: rule.remark || null,
            limitType: rule.limitType || "TOTAL_TIME",
            dayPreset: rule.dayPreset || "EVERY_DAY",
            customDays: Array.isArray(rule.customDays) ? rule.customDays : [],
            totalMinutes: Number(rule.totalMinutes) || 60,
            individualLimits: rule.individualLimits || {},
            downtimeStart: rule.downtimeStart || null,
            downtimeEnd: rule.downtimeEnd || null,
            geofenceEnabled: Boolean(rule.geofenceEnabled),
            geofenceName: rule.geofenceName || null,
            geofenceRadiusMeters: Number(rule.geofenceRadiusMeters) || 200,
            targetPackages,
            isActive: true,
          };

          const existingRule = rule.id
            ? await prisma.appLimitRule.findFirst({
                where: { id: rule.id, childDeviceId: ownedDevice.id },
              })
            : null;

          const savedRule = existingRule
            ? await prisma.appLimitRule.update({
                where: { id: existingRule.id },
                data: ruleData,
              })
            : await prisma.appLimitRule.create({
                data: ruleData,
              });

          io.to(`device:${ownedDevice.id}`).emit("child:rules_updated", {
            type: "APP_LIMIT_UPSERTED",
            rule: savedRule,
          });

          console.log(
            `[SOCKET] Saved app limit rule (${savedRule.id}) for device:${ownedDevice.id}`,
          );
        } catch (err) {
          console.error("[SOCKET] parent:save_app_limits error:", err.message);
        }
      });

      // 4. Delete App Time Limit Rule
      socket.on("parent:delete_app_limit", async ({ deviceId, ruleId }) => {
        try {
          if (!deviceId || !ruleId) return;

          const ownedDevice = await prisma.childDevice.findFirst({
            where: { id: deviceId, parentId: parent.id },
            select: { id: true },
          });
          if (!ownedDevice) return;

          await prisma.appLimitRule.deleteMany({
            where: { id: ruleId, childDeviceId: ownedDevice.id },
          });

          io.to(`device:${ownedDevice.id}`).emit("child:rules_updated", {
            type: "APP_LIMIT_DELETED",
            ruleId,
          });

          console.log(
            `[SOCKET] Deleted app limit rule (${ruleId}) for device:${ownedDevice.id}`,
          );
        } catch (err) {
          console.error("[SOCKET] parent:delete_app_limit error:", err.message);
        }
      });
    }

    // ------------------------------------------
    // B. CHILD SOCKET FLOW
    // ------------------------------------------
    if (role === "CHILD" && device) {
      roomName = `device:${device.id}`;
      socket.join(roomName);
      console.log(
        `[SOCKET] Child connected -> ${device.deviceName} (${roomName})`,
      );

      // Update device online status and notify parent
      try {
        await prisma.childDevice.update({
          where: { id: device.id },
          data: { isActive: true },
        });

        io.to(`parent:${device.parentId}`).emit("device:status", {
          deviceId: device.id,
          hardwareId: device.hardwareId,
          isActive: true,
        });
      } catch (err) {
        console.error("[SOCKET] Child online status error:", err.message);
      }

      // 1. Real-time Installed Apps Sync (Bulk Transaction)
      socket.on("child:sync_apps", async (payload) => {
        const installedApps = payload?.installedApps;

        if (!Array.isArray(installedApps) || installedApps.length === 0) {
          return;
        }

        // Skip if another sync transaction for this device is already in progress
        if (activeDeviceSyncs.has(device.id)) {
          return;
        }

        activeDeviceSyncs.add(device.id);

        try {
          // Deduplicate incoming apps by packageName
          const uniqueAppsMap = new Map();
          for (const app of installedApps) {
            if (app?.packageName && app?.appName) {
              uniqueAppsMap.set(app.packageName, {
                childDeviceId: device.id,
                packageName: String(app.packageName),
                appName: String(app.appName),
                isSystemApp: Boolean(app.isSystemApp),
                isInstalled: true,
              });
            }
          }

          const sanitizedApps = Array.from(uniqueAppsMap.values());
          const activePackageNames = sanitizedApps.map((a) => a.packageName);

          await prisma.$transaction(
            async (tx) => {
              // 1. Mark apps no longer present on device as uninstalled
              await tx.childApp.updateMany({
                where: {
                  childDeviceId: device.id,
                  isInstalled: true,
                  packageName: { notIn: activePackageNames },
                },
                data: {
                  isInstalled: false,
                  uninstalledAt: new Date(),
                },
              });

              // 2. Re-enable apps that were previously uninstalled but reinstalled
              await tx.childApp.updateMany({
                where: {
                  childDeviceId: device.id,
                  packageName: { in: activePackageNames },
                  isInstalled: false,
                },
                data: {
                  isInstalled: true,
                  uninstalledAt: null,
                },
              });

              // 3. Bulk insert newly discovered apps in a single query
              await tx.childApp.createMany({
                data: sanitizedApps,
                skipDuplicates: true,
              });
            },
            {
              maxWait: 10000,
              timeout: 20000,
            },
          );

          // Fetch updated state and emit to parent dashboard
          const allApps = await prisma.childApp.findMany({
            where: { childDeviceId: device.id },
            select: {
              id: true,
              packageName: true,
              appName: true,
              isSystemApp: true,
              isInstalled: true,
              isBlocked: true,
              isAlwaysAllowed: true,
              installedAt: true,
              uninstalledAt: true,
            },
            orderBy: { appName: "asc" },
          });

          const installed = allApps.filter((a) => a.isInstalled);
          const uninstalled = allApps
            .filter((a) => !a.isInstalled && !a.isSystemApp)
            .sort((a, b) => {
              const timeA = a.uninstalledAt
                ? new Date(a.uninstalledAt).getTime()
                : 0;
              const timeB = b.uninstalledAt
                ? new Date(b.uninstalledAt).getTime()
                : 0;
              return timeB - timeA;
            });

          io.to(`parent:${device.parentId}`).emit("parent:apps_updated", {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            appSummary: {
              total: allApps.length,
              installed: installed.length,
              uninstalled: uninstalled.length,
            },
            installedApps: installed,
            uninstalledApps: uninstalled,
          });

          console.log(
            `[SOCKET] Synced ${installed.length} apps for ${device.deviceName} -> parent:${device.parentId}`,
          );
        } catch (error) {
          console.error(
            `[SOCKET] child:sync_apps failed for ${device.deviceName}:`,
            error.message,
          );
        } finally {
          activeDeviceSyncs.delete(device.id);
        }
      });

      // 2. Real-time App Usage Sessions Sync from Child Device
      socket.on("child:sync_usage", async (payload) => {
        const sessions = payload?.sessions;
        if (!Array.isArray(sessions) || sessions.length === 0) return;

        try {
          const formattedData = sessions
            .filter((s) => s?.packageName && s?.startTime && s?.endTime)
            .map((s) => {
              const start = new Date(s.startTime);
              const yyyy = start.getFullYear();
              const mm = String(start.getMonth() + 1).padStart(2, "0");
              const dd = String(start.getDate()).padStart(2, "0");

              return {
                childDeviceId: device.id,
                packageName: String(s.packageName),
                startTime: start,
                endTime: new Date(s.endTime),
                durationMinutes: Math.max(
                  1,
                  Math.round(Number(s.durationMinutes) || 1),
                ),
                date: `${yyyy}-${mm}-${dd}`,
              };
            });

          if (formattedData.length === 0) return;

          await prisma.appUsageSession.createMany({
            data: formattedData,
            skipDuplicates: true,
          });

          // Recalculate today's usage summary to notify Parent in real time
          const todayDate = getTodayIsoDate();
          const todaySessions = await prisma.appUsageSession.findMany({
            where: { childDeviceId: device.id, date: todayDate },
            select: { packageName: true, durationMinutes: true },
          });

          const todayUsageByPackage = {};
          for (const item of todaySessions) {
            todayUsageByPackage[item.packageName] =
              (todayUsageByPackage[item.packageName] || 0) +
              item.durationMinutes;
          }

          io.to(`parent:${device.parentId}`).emit("parent:usage_synced", {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            syncedCount: formattedData.length,
            todayUsageByPackage,
          });

          console.log(
            `[SOCKET] Synced ${formattedData.length} usage sessions for ${device.deviceName}`,
          );
        } catch (error) {
          console.error(
            `[SOCKET] child:sync_usage failed for ${device.deviceName}:`,
            error.message,
          );
        }
      });
    }

    // ------------------------------------------
    // C. DISCONNECT HANDLER
    // ------------------------------------------
    socket.on("disconnect", async (reason) => {
      console.log(`[SOCKET] ${role} disconnected (${reason}) -> ${roomName}`);

      if (role === "CHILD" && device?.id) {
        try {
          await prisma.childDevice.update({
            where: { id: device.id },
            data: { isActive: false },
          });

          io.to(`parent:${device.parentId}`).emit("device:status", {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            isActive: false,
          });
        } catch (err) {
          console.error("[SOCKET] Child offline status error:", err.message);
        }
      }
    });
  });

  ioInstance = io;
  return io;
};

/**
 * Retrieves the active Socket.IO instance for use in REST controllers/services.
 */
export const getIO = () => {
  if (!ioInstance) {
    throw new Error("Socket.IO has not been initialized!");
  }
  return ioInstance;
};

export default initializeSocket;
