import { Server } from "socket.io";
import jwt from "jsonwebtoken";

import env from "./dotenv.js";
import { prisma } from "./database.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";
import { cacheDevicePolicy } from "../utils/policy-cache.util.js";
import { pruneRestrictedPackagesFromLimitRules } from "../controllers/app-management.controller.js";

let ioInstance = null;

// Prevents concurrent overlapping app sync transactions for the same device
const activeDeviceSyncs = new Set();

/**
 * Helper to get YYYY-MM-DD string in local server/device time.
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
  };
};

/**
 * Fetch fresh apps & active rules and broadcast current policies.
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
      where: { childDeviceId: deviceId, isActive: true },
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
      },
    }),
    prisma.permissionRequest.findMany({
      where: {
        childDeviceId: deviceId,
        type: { in: ["APP_ACCESS", "APP_UNINSTALL", "APP_INSTALL"] },
      },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: { type: true, packageName: true, status: true },
    }),
  ]);

  const installed = allApps.filter((app) => app.isInstalled);
  const uninstalled = allApps.filter(
    (app) => !app.isInstalled && !app.isSystemApp,
  );
  const latestStatusByPkg = new Map();
  const uninstallRequestStatusByPkg = {};
  let installRequestStatus = null;
  for (const r of pendingReqs) {
    if (r.type === "APP_INSTALL") {
      if (!installRequestStatus) installRequestStatus = r.status;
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
    (!deviceState?.installMode && deviceState?.allowAppInstall)
      ? "ALLOW_ALL"
      : "BLOCK_ALL";
  const normUninstallMode =
    deviceState?.uninstallMode === "ALLOW_ALL" ||
    (!deviceState?.uninstallMode && deviceState?.allowUninstall)
      ? "ALLOW_ALL"
      : "BLOCK_ALL";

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
    installUnlockUntilMs: 0,
    installRequestStatus: null,
    isDeviceOwner: Boolean(deviceState?.isDeviceOwner),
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
 * Initializes and configures the Socket.IO server.
 */
const initializeSocket = (httpServer) => {
  const io = new Server(httpServer, {
    transports: ["polling", "websocket"],
    maxHttpBufferSize: 15 * 1024 * 1024, // 15MB to support app icons in child:sync_apps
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
            permissionRequests: {
              orderBy: { createdAt: "desc" },
              take: 30,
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

        const devices = rawDevices.map(formatDevicePayload);
        socket.emit("family:sync", { devices });
      } catch (err) {
        console.error("[SOCKET] Failed initial family:sync:", err.message);
      }

      // 1. Parent updates blocked apps
      // Rule: Apps in AlwaysAllowed cannot be blocked directly; remove from AlwaysAllowed first.
      // Emergency/dialer/system apps cannot be blocked.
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
              // Reset non-exempt, non-always-allowed apps to unblocked first,
              // then apply safeBlockedPackages. AlwaysAllowed apps stay unblocked & untouched.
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

              // Ensure exempt apps are never blocked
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
      // Rule: Parent can add or remove apps in AlwaysAllowed, without blocking inside this list.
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
          );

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
                  Object.entries(rule.individualLimits).filter(([pkg]) =>
                    targetPackages.includes(pkg),
                  ),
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

          const ruleData = {
            childDeviceId: ownedDevice.id,
            remark: rule.remark || null,
            limitType: rule.limitType || "TOTAL_TIME",
            dayPreset: rule.dayPreset || "EVERY_DAY",
            customDays: Array.isArray(rule.customDays) ? rule.customDays : [],
            totalMinutes: Number(rule.totalMinutes) || 60,
            individualLimits: sanitizedIndividualLimits,
            downtimeStart: rule.downtimeStart || null,
            downtimeEnd: rule.downtimeEnd || null,
            geofenceEnabled: Boolean(rule.geofenceEnabled),
            geofenceName: rule.geofenceName || null,
            geofenceLatitude: Boolean(rule.geofenceEnabled) ? parsedLat : null,
            geofenceLongitude: Boolean(rule.geofenceEnabled) ? parsedLng : null,
            geofenceRadiusMeters: Number(rule.geofenceRadiusMeters) || 200,
            targetPackages,
            isActive: true,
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

      // 5. Parent updates Global App Install & Uninstall Protection Modes (4 independent states)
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

            const nextInstallMode =
              installMode === "ALLOW_ALL"
                ? "ALLOW_ALL"
                : installMode === "BLOCK_ALL"
                  ? "BLOCK_ALL"
                  : ownedDevice.installMode === "ALLOW_ALL"
                    ? "ALLOW_ALL"
                    : "BLOCK_ALL";

            const nextUninstallMode =
              uninstallMode === "ALLOW_ALL"
                ? "ALLOW_ALL"
                : uninstallMode === "BLOCK_ALL"
                  ? "BLOCK_ALL"
                  : ownedDevice.uninstallMode === "ALLOW_ALL"
                    ? "ALLOW_ALL"
                    : "BLOCK_ALL";

            await prisma.childDevice.update({
              where: { id: ownedDevice.id },
              data: {
                installMode: nextInstallMode,
                uninstallMode: nextUninstallMode,
                allowAppInstall: nextInstallMode === "ALLOW_ALL",
                allowUninstall: nextUninstallMode === "ALLOW_ALL",
                installUnlockUntil: null,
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
    }

    // ------------------------------------------
    // B. CHILD SOCKET FLOW
    // ------------------------------------------

    if (role === "CHILD" && device) {
      roomName = `device:${device.id}`;
      socket.join(roomName);
      socket.join(`child_${device.hardwareId}`);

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
      // Default state for newly discovered non-exempt apps: blocked = true, alwaysAllowed = false.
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

                // Exempt emergency/dialer/system apps stay unblocked;
                // all other newly discovered apps start blocked by default.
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
              // Remove stale headless system daemon rows that are no longer part of launchable apps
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
                    isBlocked: true,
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
              maxWait: 10000,
              timeout: 20000,
            },
          );

          // Update appIconUrl in parallel batches outside the transaction for existing apps missing an icon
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
            for (let i = 0; i < toUpdate.length; i += 15) {
              const chunk = toUpdate.slice(i, i + 15);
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
          const formattedData = sessions
            .filter(
              (session) =>
                session?.packageName && session?.startTime && session?.endTime,
            )
            .map((session) => {
              const start = new Date(session.startTime);

              const yyyy = start.getFullYear();
              const mm = String(start.getMonth() + 1).padStart(2, "0");
              const dd = String(start.getDate()).padStart(2, "0");

              return {
                childDeviceId: device.id,
                packageName: String(session.packageName),
                startTime: start,
                endTime: new Date(session.endTime),
                durationMinutes: Math.max(
                  1,
                  Math.round(Number(session.durationMinutes) || 1),
                ),
                date: `${yyyy}-${mm}-${dd}`,
              };
            });

          if (formattedData.length === 0) return;

          await prisma.appUsageSession.createMany({
            data: formattedData,
            skipDuplicates: true,
          });

          const todayDate = getTodayIsoDate();

          const todaySessions = await prisma.appUsageSession.findMany({
            where: {
              childDeviceId: device.id,
              date: todayDate,
            },
            select: {
              packageName: true,
              durationMinutes: true,
            },
          });

          const todayUsageByPackage = {};

          for (const item of todaySessions) {
            todayUsageByPackage[item.packageName] =
              (todayUsageByPackage[item.packageName] || 0) +
              item.durationMinutes;
          }

          const usagePayload = {
            deviceId: device.id,
            hardwareId: device.hardwareId,
            syncedCount: formattedData.length,
            todayUsageByPackage,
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
          // Only mark child offline if no other socket (e.g. Child App vs SafeBrowser) remains in the device room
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
 * Retrieves the active Socket.IO instance.
 */
export const getIO = () => {
  if (!ioInstance) {
    throw new Error("Socket.IO has not been initialized!");
  }

  return ioInstance;
};

export default initializeSocket;
