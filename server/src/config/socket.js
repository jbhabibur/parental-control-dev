import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import env from "./dotenv.js";
import { prisma } from "./database.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";
import { cacheDevicePolicy, getRedisOrMemory } from "./redis.js";
import { getDhakaIsoDate } from "../utils/dhaka-time.helper.js";
import {
  pruneRestrictedPackagesFromLimitRules,
  upsertAppUsageSessionsAndBuildMaps,
} from "../controllers/app-management.controller.js";
import { registerPushToken } from "../utils/push-notification.util.js";

let ioInstance = null;

// Prevents concurrent overlapping app sync transactions for the same device
const activeDeviceSyncs = new Set();

/**
- Helper to get YYYY-MM-DD string in Bangladesh Standard Time (Asia/Dhaka, UTC+6).
 */
const getTodayIsoDate = () => getDhakaIsoDate();

/**
- Formats a child device record with structured installed/uninstalled app lists.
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

  const todayUsageSecondsByPackage = {};

  if (Array.isArray(device.usageSessions)) {
    for (const session of device.usageSessions) {
      const diff =
        session.startTime && session.endTime
          ? new Date(session.endTime).getTime() -
          new Date(session.startTime).getTime()
          : 0;
      const secs =
        diff >= 1000
          ? Math.round(diff / 1000)
          : Math.max(0, (session.durationMinutes || 0) * 60);
      todayUsageSecondsByPackage[session.packageName] =
        (todayUsageSecondsByPackage[session.packageName] || 0) + secs;
    }
  }

  const todayUsageByPackage = {};
  for (const [pkg, secs] of Object.entries(todayUsageSecondsByPackage)) {
    todayUsageByPackage[pkg] = Math.floor(secs / 60);
  }

  const {
    apps: _omitted,
    usageSessions: _omittedUsage,
    ...deviceMeta
  } = device;

  const {
    systemProtectedPackages = [],
    blockedPackages = [],
    allowedPackages = [],
    alwaysAllowedPackages = [],
    limitedPackages = [],
    temporarilyUnlockedPackages = [],
    temporaryUnlocks = {},
    enrichedApps = installedApps,
  } = computeEffectiveAppLists(installedApps, device.appLimitRules || []) || {};

  const allReqs = Array.isArray(device.permissionRequests)
    ? device.permissionRequests
    : [];
  const pendingReqs = allReqs.filter((r) => r.status === "PENDING");
  const pendingRequestsCount = pendingReqs.length;
  const deviceOnCount = device.isActive ? 1 : 0;

  return {
    ...deviceMeta,
    permissionRequests: allReqs,
    appSummary: {
      total: apps.length,
      installed: enrichedApps.length,
      uninstalled: uninstalledApps.length,
      blocked: blockedPackages.length,
      alwaysAllowed: alwaysAllowedPackages.length,
      limited: limitedPackages.length,
      temporarilyUnlocked: temporarilyUnlockedPackages.length,
    },
    alertSummary: {
      unreadCount: pendingRequestsCount + deviceOnCount,
      pendingRequestsCount,
      deviceOnCount,
      missingPermissionsCount: 0,
    },
    installedApps: enrichedApps,
    uninstalledApps,
    systemProtectedPackages,
    blockedPackages,
    allowedPackages,
    alwaysAllowedPackages,
    limitedPackages,
    temporarilyUnlockedPackages,
    temporaryUnlocks,
    todayUsageByPackage,
    todayUsageSecondsByPackage,
    todayDate: getTodayIsoDate(),
  };
};

/**
- Fetch fresh apps & active rules and broadcast current policies.
 */
export const broadcastUpdatedDevicePolicies = async (
  io,
  deviceId,
  parentId,
  hardwareId,
  eventMeta = {},
) => {
  const [allApps, activeRules, deviceState, pendingReqs] = await Promise.all([
    prisma.childApp.findMany({
      where: { childDeviceId: deviceId },
      select: {
        id: true,
        packageName: true,
        appName: true,
        isSystemApp: true,
        isEmergencyApp: true,
        isInstalled: true,
        isBlocked: true,
        isAlwaysAllowed: true,
        appIconUrl: true,
        temporaryUnlockUntil: true,
        uninstallUnlockUntil: true,
        installedAt: true,
        uninstalledAt: true,
      },
      orderBy: { appName: "asc" },
    }),
    prisma.appLimitRule.findMany({
      where: { childDeviceId: deviceId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.childDevice.findUnique({
      where: { id: deviceId },
      select: {
        isLocked: true,
        lockPin: true,
        isInternetBlocked: true,
        allowAppInstall: true,
        allowUninstall: true,
        installMode: true,
        uninstallMode: true,
        installUnlockUntil: true,
        isDeviceOwner: true,
        allowChildReply: true,
        replyDisabledUntil: true,
        replyDisabledReason: true,
      },
    }),
    prisma.permissionRequest.findMany({
      where: {
        childDeviceId: deviceId,
        type: { in: ["APP_ACCESS", "APP_UNINSTALL", "APP_INSTALL"] },
      },
      orderBy: { createdAt: "desc" },
      take: env.SOCKET_LIMIT_PENDING_REQUESTS,
      select: {
        type: true,
        packageName: true,
        appName: true,
        status: true,
        expiresAt: true,
        parentNote: true,
      },
    }),
  ]);

  const installed = allApps.filter((app) => app.isInstalled);
  const uninstalled = allApps.filter(
    (app) => !app.isInstalled && !app.isSystemApp,
  );
  const latestStatusByPkg = new Map();
  const uninstallRequestStatusByPkg = {};
  const installUnlocks = {};
  let installRequestStatus = null;
  const nowMs = Date.now();
  for (const r of pendingReqs) {
    if (r.type === "APP_INSTALL") {
      if (!installRequestStatus) installRequestStatus = r.status;
      if (r.status === "APPROVED" && r.expiresAt) {
        const expMs = new Date(r.expiresAt).getTime();
        if (Number.isFinite(expMs) && expMs > nowMs) {
          if (r.packageName && r.packageName !== "com.android.vending") {
            installUnlocks[r.packageName] = expMs;
          }
          if (r.appName) {
            installUnlocks[String(r.appName).trim().toLowerCase()] = expMs;
          }
        }
      }
      continue;
    }
    if (!r.packageName) continue;
    if (r.type === "APP_ACCESS" && !latestStatusByPkg.has(r.packageName)) {
      latestStatusByPkg.set(r.packageName, r.status);
    } else if (
      r.type === "APP_UNINSTALL" &&
      !uninstallRequestStatusByPkg[r.packageName]
    ) {
      uninstallRequestStatusByPkg[r.packageName] = r.status;
    }
  }
  const pendingRequestPackages = [];
  const rejectedRequestPackages = [];
  for (const [pkg, st] of latestStatusByPkg.entries()) {
    if (st === "PENDING") pendingRequestPackages.push(pkg);
    else if (st === "REJECTED") rejectedRequestPackages.push(pkg);
  }

  const {
    systemProtectedPackages,
    blockedPackages,
    allowedPackages,
    alwaysAllowedPackages,
    limitedPackages,
    temporarilyUnlockedPackages,
    temporaryUnlocks,
    uninstallUnlockedPackages,
    uninstallUnlocks,
    enrichedApps,
  } = computeEffectiveAppLists(installed, activeRules);

  const installUnlockUntilMs = deviceState?.installUnlockUntil
    ? new Date(deviceState.installUnlockUntil).getTime()
    : 0;
  const isInstallUnlockedNow = installUnlockUntilMs > Date.now();

  const normInstallMode =
    deviceState?.installMode === "ALLOW_ALL" ||
      deviceState?.installMode === "APPROVAL_REQUIRED" ||
      deviceState?.installMode === "BLOCK_ALL"
      ? deviceState.installMode
      : deviceState?.allowAppInstall
        ? "ALLOW_ALL"
        : "BLOCK_ALL";
  const normUninstallMode =
    deviceState?.uninstallMode === "ALLOW_ALL" ||
      deviceState?.uninstallMode === "APPROVAL_REQUIRED" ||
      deviceState?.uninstallMode === "BLOCK_ALL"
      ? deviceState.uninstallMode
      : deviceState?.allowUninstall
        ? "ALLOW_ALL"
        : "BLOCK_ALL";

  const allowChildReply = deviceState?.allowChildReply ?? true;
  const replyDisabledUntil = deviceState?.replyDisabledUntil || null;
  const replyDisabledReason = deviceState?.replyDisabledReason || null;
  const isReplyAllowedNow =
    allowChildReply &&
    (!replyDisabledUntil || new Date(replyDisabledUntil) <= new Date());

  const cacheablePolicy = {
    deviceId,
    hardwareId,
    isLocked: Boolean(deviceState?.isLocked),
    lockPin: deviceState?.lockPin || null,
    isInternetBlocked: Boolean(deviceState?.isInternetBlocked),
    allowAppInstall: normInstallMode === "ALLOW_ALL",
    allowUninstall: normUninstallMode === "ALLOW_ALL",
    installMode: normInstallMode,
    uninstallMode: normUninstallMode,
    installUnlockUntilMs: isInstallUnlockedNow ? installUnlockUntilMs : 0,
    installRequestStatus,
    installUnlocks,
    isDeviceOwner: Boolean(deviceState?.isDeviceOwner),
    allowChildReply,
    isReplyAllowedNow,
    replyDisabledUntil,
    replyDisabledReason,
    apps: enrichedApps,
    systemProtectedPackages,
    blockedPackages,
    allowedPackages,
    alwaysAllowedPackages,
    limitedPackages,
    temporarilyUnlockedPackages,
    temporaryUnlocks,
    uninstallUnlockedPackages,
    uninstallUnlocks,
    uninstallRequestStatusByPkg,
    pendingRequestPackages,
    rejectedRequestPackages,
    appLimitRules: activeRules,
    updatedAt: new Date().toISOString(),
  };

  await cacheDevicePolicy(deviceId, hardwareId, cacheablePolicy);

  const childPolicyPayload = {
    ...eventMeta,
    ...cacheablePolicy,
  };

  io.to(`device:${deviceId}`).emit("child:rules_updated", childPolicyPayload);

  if (hardwareId) {
    io.to(`child_${hardwareId}`).emit(
      "child:rules_updated",
      childPolicyPayload,
    );
  }

  const parentAppsPayload = {
    deviceId,
    hardwareId,
    installMode: normInstallMode,
    uninstallMode: normUninstallMode,
    allowAppInstall: normInstallMode === "ALLOW_ALL",
    allowUninstall: normUninstallMode === "ALLOW_ALL",
    isDeviceOwner: Boolean(deviceState?.isDeviceOwner),
    allowChildReply,
    isReplyAllowedNow,
    replyDisabledUntil,
    replyDisabledReason,
    appSummary: {
      total: allApps.length,
      installed: enrichedApps.length,
      uninstalled: uninstalled.length,
      blocked: blockedPackages.length,
      alwaysAllowed: alwaysAllowedPackages.length,
      limited: limitedPackages.length,
      temporarilyUnlocked: temporarilyUnlockedPackages.length,
      uninstallUnlocked: uninstallUnlockedPackages.length,
    },
    installedApps: enrichedApps,
    uninstalledApps: uninstalled,
    systemProtectedPackages,
    blockedPackages,
    allowedPackages,
    alwaysAllowedPackages,
    limitedPackages,
    temporarilyUnlockedPackages,
    temporaryUnlocks,
    uninstallUnlockedPackages,
    uninstallUnlocks,
    uninstallRequestStatusByPkg,
    pendingRequestPackages,
    appLimitRules: activeRules,
  };

  io.to(`parent:${parentId}`).emit("parent:apps_updated", parentAppsPayload);
  io.to(`parent_${parentId}`).emit("parent:apps_updated", parentAppsPayload);

  return cacheablePolicy;
};

/**
- Initializes and configures the Socket.IO server strictly from env.
 */
const initializeSocket = (httpServer) => {
  const allowedOrigins = new Set(env.CLIENT_ORIGINS);

  const io = new Server(httpServer, {
    transports: ["polling", "websocket"],
    maxHttpBufferSize: env.SOCKET_MAX_HTTP_BUFFER_SIZE,
    pingTimeout: env.SOCKET_PING_TIMEOUT,
    pingInterval: env.SOCKET_PING_INTERVAL,
    cors: {
      origin(origin, callback) {
        if (!origin) {
          if (env.SOCKET_ALLOW_NO_ORIGIN) {
            return callback(null, true);
          }

          console.warn("[SOCKET] Blocked missing CORS origin");
          return callback(new Error("Origin required"));
        }

        if (allowedOrigins.has(origin)) {
          return callback(null, true);
        }

        console.warn("[SOCKET] Blocked by CORS origin:", origin);
        return callback(new Error("Origin not allowed"));
      },
      methods: env.SOCKET_METHODS,
      credentials: env.SOCKET_CREDENTIALS,
    },
  });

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
      const childSessionToken = socket.handshake.auth?.sessionToken;
      const safeBrowserToken = socket.handshake.auth?.safeBrowserToken;

      if (token && typeof token === "string" && role === "PARENT") {
        const decoded = jwt.verify(token, env.JWT_SECRET);
        const parentId = decoded.id || decoded.parentId || decoded.sub;

        if (!parentId) {
          return next(new Error("Invalid parent token payload"));
        }

        const parent = await prisma.parent.findUnique({
          where: { id: parentId },
          select: { id: true, email: true, activeSessionId: true },
        });

        if (!parent) {
          return next(new Error("Parent account not found"));
        }

        const sessionId = decoded.sid || decoded.sessionId;
        const session = sessionId
          ? await prisma.parentSession.findUnique({
              where: { sessionId },
              select: { parentId: true, revokedAt: true },
            })
          : null;
        const isLegacySession =
          !session && parent.activeSessionId === sessionId;

        if (
          !sessionId ||
          (session && (session.parentId !== parent.id || session.revokedAt)) ||
          (!session && !isLegacySession)
        ) {
          return next(new Error("Parent session has ended"));
        }

        socket.data.role = "PARENT";
        socket.data.parent = { id: parent.id, email: parent.email };
        socket.data.sessionId = sessionId;
        return next();
      }

      if (role === "CHILD" || role === "SAFE_BROWSER") {
        if (!hardwareId || typeof hardwareId !== "string") {
          return next(new Error("hardwareId is required for child connection"));
        }

        const deviceToken =
          role === "SAFE_BROWSER" ? safeBrowserToken : childSessionToken;
        if (!deviceToken || typeof deviceToken !== "string") {
          return next(new Error("A bound child session token is required"));
        }

        const childDevice = await prisma.childDevice.findFirst({
          where: {
            hardwareId,
            isBound: true,
            parentId: { not: "" },
            ...(role === "SAFE_BROWSER"
              ? { safeBrowserToken: deviceToken }
              : { sessionToken: deviceToken }),
          },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            parentId: true,
            isBound: true,
          },
        });

        if (!childDevice || !childDevice.parentId) {
          return next(new Error("Child device is not bound to any parent"));
        }
        const deviceRole = await prisma.deviceRegistry.findUnique({
          where: { hardwareId },
          select: { role: true },
        });
        if (deviceRole?.role !== "CHILD") {
          return next(new Error("Device role is not CHILD"));
        }

        socket.data.role = "CHILD";
        socket.data.clientType = role;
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
  // 2. CONNECTION & EVENT HANDLERS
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
      socket.join(`parent_${parent.id}`);

      console.log(
        `[SOCKET] Parent connected -> ${roomName} & parent_${parent.id} (${socket.id})`,
      );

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
            isLocked: true,
            allowAppInstall: true,
            allowUninstall: true,
            installUnlockUntil: true,
            allowChildReply: true,
            replyDisabledUntil: true,
            replyDisabledReason: true,
            createdAt: true,
            apps: {
              select: {
                id: true,
                packageName: true,
                appName: true,
                isSystemApp: true,
                isEmergencyApp: true,
                isInstalled: true,
                isBlocked: true,
                isAlwaysAllowed: true,
                temporaryUnlockUntil: true,
                installedAt: true,
                uninstalledAt: true,
              },
              orderBy: { appName: "asc" },
            },
            appLimitRules: {
              orderBy: { createdAt: "desc" },
            },
            usageSessions: {
              where: { date: todayDate },
              select: {
                packageName: true,
                startTime: true,
                endTime: true,
                durationMinutes: true,
              },
            },
            permissionRequests: {
              orderBy: { createdAt: "desc" },
              take: env.SOCKET_SYNC_PENDING_REQUESTS_LIMIT,
              select: {
                id: true,
                childDeviceId: true,
                type: true,
                packageName: true,
                appName: true,
                reason: true,
                status: true,
                approvalType: true,
                approvedDurationMinutes: true,
                expiresAt: true,
                respondedAt: true,
                createdAt: true,
              },
            },
          },
        });

        const devices = await Promise.all(
          rawDevices.map(async (raw) => {
            const formatted = formatDevicePayload(raw);
            try {
              const cachedAppRaw = await getRedisOrMemory(`child:current_app:${raw.id}`);
              if (cachedAppRaw) {
                const parsed = JSON.parse(cachedAppRaw);
                formatted.currentAppPackage = parsed.currentAppPackage || null;
                formatted.currentAppName = parsed.currentAppName || null;
                formatted.currentAppUpdatedAt = parsed.updatedAt || null;
              }
            } catch { }
            return formatted;
          }),
        );
        socket.emit("family:sync", { devices });
      } catch (err) {
        console.error("[SOCKET] Failed initial family:sync:", err.message);
      }

      // 1. Parent updates blocked apps
      socket.on(
        "parent:update_blocked_apps",
        async ({ deviceId, blockedPackages }) => {
          try {
            if (!deviceId || !Array.isArray(blockedPackages)) return;

            const ownedDevice = await prisma.childDevice.findFirst({
              where: {
                id: deviceId,
                parentId: parent.id,
              },
              select: {
                id: true,
                hardwareId: true,
              },
            });

            if (!ownedDevice) return;

            const currentApps = await prisma.childApp.findMany({
              where: {
                childDeviceId: ownedDevice.id,
                isInstalled: true,
              },
              select: {
                packageName: true,
                isSystemApp: true,
                isEmergencyApp: true,
                isAlwaysAllowed: true,
              },
            });

            const alwaysAllowedSet = new Set(
              currentApps
                .filter((app) => app.isAlwaysAllowed)
                .map((app) => app.packageName),
            );

            const rejectedAlwaysAllowed = blockedPackages.filter((pkg) =>
              alwaysAllowedSet.has(pkg),
            );

            const safeBlockedPackages = blockedPackages.filter((pkg) => {
              const app = currentApps.find((item) => item.packageName === pkg);
              if (!app) return false;
              if (isExemptSystemOrDialerApp(app)) return false;
              if (app.isAlwaysAllowed) return false;
              return true;
            });

            await prisma.$transaction(async (tx) => {
              await tx.childApp.updateMany({
                where: {
                  childDeviceId: ownedDevice.id,
                  isAlwaysAllowed: false,
                  isSystemApp: false,
                  isEmergencyApp: false,
                },
                data: {
                  isBlocked: false,
                },
              });

              await tx.childApp.updateMany({
                where: {
                  childDeviceId: ownedDevice.id,
                  OR: [{ isSystemApp: true }, { isEmergencyApp: true }],
                },
                data: {
                  isBlocked: false,
                },
              });

              if (safeBlockedPackages.length > 0) {
                await tx.childApp.updateMany({
                  where: {
                    childDeviceId: ownedDevice.id,
                    packageName: {
                      in: safeBlockedPackages,
                    },
                    isAlwaysAllowed: false,
                    isSystemApp: false,
                    isEmergencyApp: false,
                  },
                  data: {
                    isBlocked: true,
                  },
                });
              }

              const restrictedSet = new Set([
                ...safeBlockedPackages,
                ...alwaysAllowedSet,
              ]);
              await pruneRestrictedPackagesFromLimitRules(
                tx,
                ownedDevice.id,
                restrictedSet,
              );
            });

            if (rejectedAlwaysAllowed.length > 0) {
              socket.emit("parent:policy_warning", {
                deviceId: ownedDevice.id,
                code: "REMOVE_FROM_ALWAYS_ALLOWED_FIRST",
                message:
                  "Remove apps from Always Allowed before blocking them.",
                rejectedPackages: rejectedAlwaysAllowed,
              });
            }

            await broadcastUpdatedDevicePolicies(
              io,
              ownedDevice.id,
              parent.id,
              ownedDevice.hardwareId,
              { type: "BLOCKED_APPS" },
            );

            console.log(
              `[SOCKET] Saved & synced blocked apps (${safeBlockedPackages.length}) for device:${ownedDevice.id}`,
            );
          } catch (err) {
            console.error(
              "[SOCKET] parent:update_blocked_apps error:",
              err.message,
            );
          }
        },
      );

      // 2. Parent updates always-allowed apps
      socket.on(
        "parent:update_allowed_apps",
        async ({ deviceId, allowedPackages }) => {
          try {
            if (!deviceId || !Array.isArray(allowedPackages)) return;

            const ownedDevice = await prisma.childDevice.findFirst({
              where: {
                id: deviceId,
                parentId: parent.id,
              },
              select: {
                id: true,
                hardwareId: true,
              },
            });

            if (!ownedDevice) return;

            const validApps = await prisma.childApp.findMany({
              where: {
                childDeviceId: ownedDevice.id,
                isInstalled: true,
              },
              select: { packageName: true, isAlwaysAllowed: true },
            });

            const installedSet = new Set(validApps.map((a) => a.packageName));
            const validAllowedPackages = allowedPackages.filter((pkg) =>
              installedSet.has(pkg),
            );
            const validAllowedSet = new Set(validAllowedPackages);

            const previouslyAlwaysAllowed = validApps
              .filter(
                (a) =>
                  a.isAlwaysAllowed && !validAllowedSet.has(a.packageName),
              )
              .map((a) => a.packageName);

            await prisma.$transaction(async (tx) => {
              if (previouslyAlwaysAllowed.length > 0) {
                await tx.childApp.updateMany({
                  where: {
                    childDeviceId: ownedDevice.id,
                    packageName: { in: previouslyAlwaysAllowed },
                  },
                  data: {
                    isAlwaysAllowed: false,
                    isBlocked: false,
                  },
                });
              }

              await tx.childApp.updateMany({
                where: {
                  childDeviceId: ownedDevice.id,
                  packageName: { notIn: validAllowedPackages },
                },
                data: {
                  isAlwaysAllowed: false,
                },
              });

              if (validAllowedPackages.length > 0) {
                await tx.childApp.updateMany({
                  where: {
                    childDeviceId: ownedDevice.id,
                    packageName: {
                      in: validAllowedPackages,
                    },
                  },
                  data: {
                    isAlwaysAllowed: true,
                    isBlocked: false,
                  },
                });
              }

              await pruneRestrictedPackagesFromLimitRules(
                tx,
                ownedDevice.id,
                validAllowedSet,
              );
            });

            await broadcastUpdatedDevicePolicies(
              io,
              ownedDevice.id,
              parent.id,
              ownedDevice.hardwareId,
              { type: "ALLOWED_APPS" },
            );

            console.log(
              `[SOCKET] Saved & synced always-allowed apps (${validAllowedPackages.length}) for device:${ownedDevice.id}`,
            );
          } catch (err) {
            console.error(
              "[SOCKET] parent:update_allowed_apps error:",
              err.message,
            );
          }
        },
      );

      // 3. Create or update app limits
      socket.on("parent:save_app_limits", async ({ deviceId, rule }) => {
        try {
          if (!deviceId || !rule) return;

          const ownedDevice = await prisma.childDevice.findFirst({
            where: {
              id: deviceId,
              parentId: parent.id,
            },
            select: {
              id: true,
              hardwareId: true,
            },
          });

          if (!ownedDevice) return;

          const rawTargetPackages = Array.isArray(rule.targetPackages)
            ? rule.targetPackages
            : Array.isArray(rule.apps)
              ? rule.apps.map((app) => app.packageName).filter(Boolean)
              : [];

          const currentApps = await prisma.childApp.findMany({
            where: {
              childDeviceId: ownedDevice.id,
              isInstalled: true,
            },
            select: {
              packageName: true,
              isSystemApp: true,
              isEmergencyApp: true,
              isBlocked: true,
              isAlwaysAllowed: true,
            },
          });

          const {
            systemProtectedPackages,
            blockedPackages,
            alwaysAllowedPackages,
          } = computeEffectiveAppLists(currentApps);
          const restrictedSet = new Set([
            ...systemProtectedPackages,
            ...blockedPackages,
            ...alwaysAllowedPackages,
          ]);

          const targetPackages = rawTargetPackages.filter(
            (pkg) => !restrictedSet.has(pkg),
          ).filter((pkg, index, all) => all.indexOf(pkg) === index);

          if (targetPackages.length === 0) {
            socket.emit("parent:policy_warning", {
              deviceId: ownedDevice.id,
              code: "INVALID_LIMIT_TARGET_APPS",
              message:
                "App Time Limits (Priority 4) can only be set on apps not in System Protected, Always Allowed, or Blocked Apps.",
            });
            return;
          }

          const sanitizedIndividualLimits =
            rule.individualLimits && typeof rule.individualLimits === "object"
              ? Object.fromEntries(
                Object.entries(rule.individualLimits)
                  .filter(([pkg, value]) => {
                    const mins = Number(value);
                    return targetPackages.includes(pkg) &&
                      Number.isInteger(mins) &&
                      mins >= 1 &&
                      mins <= 1440;
                  })
                  .map(([pkg, value]) => [pkg, Number(value)]),
              )
              : {};

          const parsedLat =
            rule.geofenceLatitude !== undefined &&
              rule.geofenceLatitude !== null &&
              rule.geofenceLatitude !== "" &&
              Number.isFinite(Number(rule.geofenceLatitude))
              ? Number(rule.geofenceLatitude)
              : null;

          const parsedLng =
            rule.geofenceLongitude !== undefined &&
              rule.geofenceLongitude !== null &&
              rule.geofenceLongitude !== "" &&
              Number.isFinite(Number(rule.geofenceLongitude))
              ? Number(rule.geofenceLongitude)
              : null;

          const limitType = ["TOTAL_TIME", "INDIVIDUAL_TIME", "DOWNTIME"].includes(rule.limitType)
            ? rule.limitType
            : "TOTAL_TIME";
          const dayPreset = ["EVERY_DAY", "MON_TO_FRI", "SAT_AND_SUN", "CUSTOMIZE"].includes(rule.dayPreset)
            ? rule.dayPreset
            : "EVERY_DAY";
          const totalMinutes = Number(rule.totalMinutes);
          const safeTotalMinutes = Number.isInteger(totalMinutes) && totalMinutes >= 1 && totalMinutes <= 1440
            ? totalMinutes
            : env.SOCKET_DEFAULT_LIMIT_MINUTES;
          const radiusMeters = Number(rule.geofenceRadiusMeters);
          const safeRadiusMeters = Number.isInteger(radiusMeters) && radiusMeters >= 10 && radiusMeters <= 10000
            ? radiusMeters
            : env.SOCKET_DEFAULT_GEOFENCE_RADIUS;
          const geofenceEnabled = Boolean(rule.geofenceEnabled);
          if (
            geofenceEnabled &&
            (
              parsedLat === null ||
              parsedLng === null ||
              parsedLat < -90 ||
              parsedLat > 90 ||
              parsedLng < -180 ||
              parsedLng > 180
            )
          ) {
            socket.emit("parent:policy_warning", {
              deviceId: ownedDevice.id,
              code: "INVALID_GEOFENCE",
              message: "Geofence requires valid coordinates.",
            });
            return;
          }
          const customDays = dayPreset === "CUSTOMIZE" && Array.isArray(rule.customDays)
            ? [...new Set(rule.customDays.filter((day) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].includes(day)))]
            : [];
          if (dayPreset === "CUSTOMIZE" && customDays.length === 0) {
            socket.emit("parent:policy_warning", {
              deviceId: ownedDevice.id,
              code: "INVALID_CUSTOM_DAYS",
              message: "Choose at least one day for a custom schedule.",
            });
            return;
          }
          const safeIndividualLimits = {};
          for (const [pkg, value] of Object.entries(
            rule.individualLimits && typeof rule.individualLimits === "object"
              ? rule.individualLimits
              : {},
          )) {
            const mins = Number(value);
            if (targetPackages.includes(pkg) && Number.isInteger(mins) && mins >= 1 && mins <= 1440) {
              safeIndividualLimits[pkg] = mins;
            }
          }
          if (limitType === "INDIVIDUAL_TIME") {
            for (const pkg of targetPackages) {
              if (!safeIndividualLimits[pkg]) safeIndividualLimits[pkg] = safeTotalMinutes;
            }
          }

          const ruleData = {
            childDeviceId: ownedDevice.id,
            remark: rule.remark || null,
            limitType,
            dayPreset,
            customDays,
            totalMinutes: safeTotalMinutes,
            individualLimits: limitType === "INDIVIDUAL_TIME"
              ? safeIndividualLimits
              : sanitizedIndividualLimits,
            downtimeStart: rule.downtimeStart || null,
            downtimeEnd: rule.downtimeEnd || null,
            geofenceEnabled,
            geofenceName: rule.geofenceName || null,
            geofenceAddress: rule.geofenceAddress || null,
            geofenceMapUrl: geofenceEnabled
              ? (rule.geofenceMapUrl ||
                (parsedLat !== null && parsedLng !== null
                  ? `https://www.google.com/maps/search/?api=1&query=${parsedLat},${parsedLng}`
                  : null))
              : null,
            geofenceLatitude: geofenceEnabled ? parsedLat : null,
            geofenceLongitude: geofenceEnabled ? parsedLng : null,
            geofenceRadiusMeters: safeRadiusMeters,
            targetPackages,
            isActive: typeof rule.isActive === "boolean" ? rule.isActive : true,
          };

          const existingRule =
            rule.id && !String(rule.id).startsWith("limit_")
              ? await prisma.appLimitRule.findFirst({
                where: {
                  id: rule.id,
                  childDeviceId: ownedDevice.id,
                },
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

          await broadcastUpdatedDevicePolicies(
            io,
            ownedDevice.id,
            parent.id,
            ownedDevice.hardwareId,
            {
              type: "APP_LIMIT_UPSERTED",
              rule: savedRule,
            },
          );

          console.log(
            `[SOCKET] Saved app limit rule (${savedRule.id}) for device:${ownedDevice.id}`,
          );
        } catch (err) {
          console.error("[SOCKET] parent:save_app_limits error:", err.message);
        }
      });

      // 4. Delete app limit rule
      socket.on("parent:delete_app_limit", async ({ deviceId, ruleId }) => {
        try {
          if (!deviceId || !ruleId) return;

          const ownedDevice = await prisma.childDevice.findFirst({
            where: {
              id: deviceId,
              parentId: parent.id,
            },
            select: {
              id: true,
              hardwareId: true,
            },
          });

          if (!ownedDevice) return;

          await prisma.appLimitRule.deleteMany({
            where: {
              id: ruleId,
              childDeviceId: ownedDevice.id,
            },
          });

          await broadcastUpdatedDevicePolicies(
            io,
            ownedDevice.id,
            parent.id,
            ownedDevice.hardwareId,
            {
              type: "APP_LIMIT_DELETED",
              ruleId,
            },
          );
        } catch (err) {
          console.error(
            "[SOCKET] parent:delete_app_limit error:",
            err.message,
          );
        }
      });

      // 5. Parent updates Global App Install & Uninstall Protection Modes
      socket.on(
        "parent:update_protection_modes",
        async ({ deviceId, installMode, uninstallMode }) => {
          try {
            if (!deviceId) return;
            const ownedDevice = await prisma.childDevice.findFirst({
              where: { id: deviceId, parentId: parent.id },
              select: {
                id: true,
                hardwareId: true,
                installMode: true,
                uninstallMode: true,
              },
            });
            if (!ownedDevice) return;

            const validModes = new Set(["ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL"]);
            const nextInstallMode = validModes.has(installMode)
              ? installMode
              : ownedDevice.installMode;

            const nextUninstallMode = validModes.has(uninstallMode)
              ? uninstallMode
              : ownedDevice.uninstallMode;

            await prisma.childDevice.update({
              where: { id: ownedDevice.id },
              data: {
                installMode: nextInstallMode,
                uninstallMode: nextUninstallMode,
                allowAppInstall: nextInstallMode === "ALLOW_ALL",
                allowUninstall: nextUninstallMode === "ALLOW_ALL",
                ...(nextInstallMode !== "APPROVAL_REQUIRED"
                  ? { installUnlockUntil: null }
                  : {}),
              },
            });

            await broadcastUpdatedDevicePolicies(
              io,
              ownedDevice.id,
              parent.id,
              ownedDevice.hardwareId,
              {
                type: "APP_MANAGEMENT_POLICY_UPDATED",
                installMode: nextInstallMode,
                uninstallMode: nextUninstallMode,
              },
            );
          } catch (err) {
            console.error(
              "[SOCKET] parent:update_protection_modes error:",
              err.message,
            );
          }
        },
      );

      // 6. Parent typing indicator in chat
      socket.on("chat:typing", async ({ deviceId, isTyping } = {}) => {
        try {
          if (!deviceId) return;
          const ownedDevice = await prisma.childDevice.findFirst({
            where: { id: deviceId, parentId: parent.id },
            select: { id: true, hardwareId: true },
          });
          if (!ownedDevice) return;

          const payload = {
            childDeviceId: ownedDevice.id,
            senderRole: "PARENT",
            isTyping: Boolean(isTyping),
          };

          io.to(`device:${ownedDevice.id}`).emit("chat:typing", payload);
          if (ownedDevice.hardwareId) {
            io.to(`child_${ownedDevice.hardwareId}`).emit("chat:typing", payload);
          }
        } catch (err) {
          console.error("[SOCKET] parent chat:typing error:", err.message);
        }
      });

      // 7. Register FCM token for chat heads-up push notifications
      socket.on("push:register_token", async ({ token } = {}) => {
        try {
          await registerPushToken({ role: "PARENT", ownerId: parent.id, token });
        } catch (err) {
          console.error("[SOCKET] parent push:register_token error:", err.message);
        }
      });
    }

    // ------------------------------------------
    // B. CHILD SOCKET FLOW
    // ------------------------------------------

    if (role === "CHILD" && device) {
      roomName = `device:${device.id}`;
      socket.join(roomName);
      socket.join(`child_${device.hardwareId}`);
      socket.join(`child:${device.hardwareId}`);
      socket.join(`hardware:${device.hardwareId}`);

      console.log(
        `[SOCKET] Child connected -> ${device.deviceName} (${roomName} & child_${device.hardwareId})`,
      );

      try {
        await prisma.childDevice.update({
          where: { id: device.id },
          data: {
            isActive: true,
            lastSyncedAt: new Date(),
          },
        });

        const statusPayload = {
          deviceId: device.id,
          hardwareId: device.hardwareId,
          isActive: true,
        };

        io.to(`parent:${device.parentId}`).emit("device:status", statusPayload);
        io.to(`parent_${device.parentId}`).emit("device:status", statusPayload);

        await broadcastUpdatedDevicePolicies(
          io,
          device.id,
          device.parentId,
          device.hardwareId,
          { type: "INITIAL_POLICY_SYNC" },
        );
      } catch (err) {
        console.error(
          "[SOCKET] Child online status & policy sync error:",
          err.message,
        );
      }

      socket.on("child:request_policies", async () => {
        try {
          await broadcastUpdatedDevicePolicies(
            io,
            device.id,
            device.parentId,
            device.hardwareId,
            { type: "MANUAL_POLICY_SYNC" },
          );
        } catch (err) {
          console.error("[SOCKET] child:request_policies error:", err.message);
        }
      });

      // 1. Installed apps sync
      socket.on("child:sync_apps", async (payload) => {
        const installedApps = payload?.installedApps;

        if (!Array.isArray(installedApps) || installedApps.length === 0) {
          return;
        }

        if (activeDeviceSyncs.has(device.id)) {
          return;
        }

        activeDeviceSyncs.add(device.id);

        try {
          const uniqueAppsMap = new Map();

          for (const app of installedApps) {
            if (app?.packageName && app?.appName) {
              const pkg = String(app.packageName);
              const isExempt = isExemptSystemOrDialerApp(app);

              uniqueAppsMap.set(pkg, {
                childDeviceId: device.id,
                packageName: pkg,
                appName: String(app.appName),
                appIconUrl: app.iconBase64 || app.appIconUrl || null,
                isSystemApp: Boolean(app.isSystemApp),
                isEmergencyApp: isExempt,
                isInstalled: true,
                isBlocked: !isExempt,
                isAlwaysAllowed: false,
              });
            }
          }

          const sanitizedApps = Array.from(uniqueAppsMap.values());
          const activePackageNames = sanitizedApps.map(
            (app) => app.packageName,
          );
          const nonSystemPackageNames = sanitizedApps
            .filter((app) => !app.isSystemApp)
            .map((app) => app.packageName);

          await prisma.$transaction(
            async (tx) => {
              await tx.childApp.deleteMany({
                where: {
                  childDeviceId: device.id,
                  isSystemApp: true,
                  packageName: {
                    notIn: activePackageNames,
                  },
                },
              });

              if (nonSystemPackageNames.length > 0) {
                await tx.childApp.updateMany({
                  where: {
                    childDeviceId: device.id,
                    packageName: { in: nonSystemPackageNames },
                    isSystemApp: true,
                  },
                  data: {
                    isSystemApp: false,
                    isEmergencyApp: false,
                  },
                });
              }

              await tx.childApp.updateMany({
                where: {
                  childDeviceId: device.id,
                  isInstalled: true,
                  packageName: {
                    notIn: activePackageNames,
                  },
                },
                data: {
                  isInstalled: false,
                  uninstalledAt: new Date(),
                },
              });

              await tx.childApp.updateMany({
                where: {
                  childDeviceId: device.id,
                  packageName: {
                    in: activePackageNames,
                  },
                  isInstalled: false,
                },
                data: {
                  isInstalled: true,
                  uninstalledAt: null,
                },
              });

              await tx.childApp.createMany({
                data: sanitizedApps,
                skipDuplicates: true,
              });
            },
            {
              maxWait: env.SOCKET_TX_MAX_WAIT,
              timeout: env.SOCKET_TX_TIMEOUT,
            },
          );

          const appsWithIcon = sanitizedApps.filter((a) => a.appIconUrl);
          if (appsWithIcon.length > 0) {
            const existingApps = await prisma.childApp.findMany({
              where: {
                childDeviceId: device.id,
                packageName: { in: appsWithIcon.map((a) => a.packageName) },
              },
              select: { packageName: true, appIconUrl: true },
            });
            const existingIconMap = new Map(
              existingApps.map((a) => [a.packageName, a.appIconUrl]),
            );
            const toUpdate = appsWithIcon.filter(
              (a) => !existingIconMap.get(a.packageName),
            );
            for (let i = 0; i < toUpdate.length; i += env.SOCKET_ICON_BATCH_SIZE) {
              const chunk = toUpdate.slice(i, i + env.SOCKET_ICON_BATCH_SIZE);
              await Promise.all(
                chunk.map((appItem) =>
                  prisma.childApp.updateMany({
                    where: {
                      childDeviceId: device.id,
                      packageName: appItem.packageName,
                    },
                    data: { appIconUrl: appItem.appIconUrl },
                  }),
                ),
              );
            }
          }

          await broadcastUpdatedDevicePolicies(
            io,
            device.id,
            device.parentId,
            device.hardwareId,
            { type: "APPS_SYNCED" },
          );

          console.log(
            `[SOCKET] Synced ${sanitizedApps.length} apps (${appsWithIcon.length} with icons) for ${device.deviceName} -> parent:${device.parentId}`,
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

      // 2. App usage sessions sync
      socket.on("child:sync_usage", async (payload) => {
        const sessions = payload?.sessions;

        if (!Array.isArray(sessions) || sessions.length === 0) {
          return;
        }

        try {
          const { syncedCount, todayUsageByPackage, todayUsageSecondsByPackage } =
            await upsertAppUsageSessionsAndBuildMaps(device.id, sessions);

          if (syncedCount === 0) return;

          const usagePayload = {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            syncedCount,
            todayDate: getTodayIsoDate(),
            todayUsageByPackage,
            todayUsageSecondsByPackage,
            ...(payload?.currentAppPackage !== undefined
              ? {
                currentAppPackage: payload.currentAppPackage || null,
                currentAppName: payload.currentAppName || null,
                currentAppUpdatedAt: new Date().toISOString(),
              }
              : {}),
          };

          io.to(`parent:${device.parentId}`).emit(
            "parent:usage_synced",
            usagePayload,
          );
          io.to(`parent_${device.parentId}`).emit(
            "parent:usage_synced",
            usagePayload,
          );

          console.log(
            `[SOCKET] Synced ${syncedCount} usage sessions for ${device.deviceName}`,
          );
        } catch (error) {
          console.error(
            `[SOCKET] child:sync_usage failed for ${device.deviceName}:`,
            error.message,
          );
        }
      });

      // 3. Child typing indicator in chat
      socket.on("chat:typing", ({ isTyping } = {}) => {
        if (!device.parentId) return;

        const payload = {
          childDeviceId: device.id,
          senderRole: "CHILD",
          isTyping: Boolean(isTyping),
        };

        io.to(`parent:${device.parentId}`).emit("chat:typing", payload);
        io.to(`parent_${device.parentId}`).emit("chat:typing", payload);
      });

      // 4. Register FCM token for chat heads-up push notifications
      socket.on("push:register_token", async ({ token } = {}) => {
        try {
          await registerPushToken({ role: "CHILD", ownerId: device.id, token });
        } catch (err) {
          console.error("[SOCKET] child push:register_token error:", err.message);
        }
      });
    }

    // ------------------------------------------
    // C. DISCONNECT HANDLER
    // ------------------------------------------

    socket.on("disconnect", async (reason) => {
      if (role === "CHILD" && device?.id) {
        try {
          const remainingSockets = await io.in(roomName).fetchSockets();
          if (remainingSockets.length > 0) {
            return;
          }

          await prisma.childDevice.update({
            where: { id: device.id },
            data: { isActive: false },
          });

          const offlinePayload = {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            isActive: false,
          };

          io.to(`parent:${device.parentId}`).emit(
            "device:status",
            offlinePayload,
          );
          io.to(`parent_${device.parentId}`).emit(
            "device:status",
            offlinePayload,
          );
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
- Retrieves the active Socket.IO instance.
 */
export const getIO = () => {
  if (!ioInstance) {
    throw new Error("Socket.IO has not been initialized!");
  }

  return ioInstance;
};

export default initializeSocket;