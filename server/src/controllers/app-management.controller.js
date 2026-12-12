import { prisma } from "../config/database.js";
import {
  getIO,
  broadcastUpdatedDevicePolicies,
} from "../config/socket.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";
import {
  cacheDevicePolicy,
  getCachedPolicyByDeviceId,
  getCachedPolicyByHardwareId,
  setRedisOrMemory,
} from "../config/redis.js";
import {
  getDhakaIsoDate,
  aggregateTodayUsageFromSessions,
} from "../utils/dhaka-time.helper.js";
import { expireTemporaryAppUnlocks } from "./permission-request.controller.js";

/**
 * Helper: Safely extract authenticated Parent ID regardless of middleware property name.
 */
const getAuthenticatedParentId = (req) => {
  return req.user?.id || req.parent?.id || req.userId || req.parentId;
};

/**
 * Verify that the authenticated parent owns the target child device.
 */
const verifyDeviceOwnership = async (parentId, deviceId) => {
  if (!parentId || !deviceId) return null;
  return prisma.childDevice.findFirst({
    where: { id: deviceId, parentId },
    select: {
      id: true,
      hardwareId: true,
      parentId: true,
      deviceName: true,
      isLocked: true,
      allowAppInstall: true,
      allowUninstall: true,
      installMode: true,
      uninstallMode: true,
      isDeviceOwner: true,
    },
  });
};

/**
 * Helper: Automatically strip packages that are now Blocked or AlwaysAllowed from existing AppLimitRules
 * so Condition 3 (limits only apply to apps neither in AlwaysAllowed nor in Blocked) always holds.
 */
export const pruneRestrictedPackagesFromLimitRules = async (
  tx,
  childDeviceId,
  restrictedPackagesSet,
) => {
  if (!restrictedPackagesSet || restrictedPackagesSet.size === 0) return;

  const existingRules = await tx.appLimitRule.findMany({
    where: { childDeviceId },
  });

  for (const rule of existingRules) {
    const currentTargets = Array.isArray(rule.targetPackages)
      ? rule.targetPackages
      : [];
    const filteredTargets = currentTargets.filter(
      (pkg) => !restrictedPackagesSet.has(pkg),
    );

    if (filteredTargets.length !== currentTargets.length) {
      const nextIndividual =
        rule.individualLimits && typeof rule.individualLimits === "object"
          ? Object.fromEntries(
            Object.entries(rule.individualLimits).filter(
              ([pkg]) => !restrictedPackagesSet.has(pkg),
            ),
          )
          : {};

      if (filteredTargets.length === 0) {
        await tx.appLimitRule.delete({ where: { id: rule.id } });
      } else {
        await tx.appLimitRule.update({
          where: { id: rule.id },
          data: {
            targetPackages: filteredTargets,
            individualLimits: nextIndividual,
          },
        });
      }
    }
  }
};

/**
 * GET /api/app-management/child-policy/:hardwareId
 * Public/Child endpoint: Returns cached or fresh effective policies for the Child device.
 */
export const getChildPolicyByHardwareId = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;
    if (!hardwareId) {
      return res
        .status(400)
        .json({ success: false, message: "hardwareId is required" });
    }

    await expireTemporaryAppUnlocks();

    const cached = await getCachedPolicyByHardwareId(hardwareId);
    if (cached) {
      return res.status(200).json({
        success: true,
        cached: true,
        data: cached,
      });
    }

    const device = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        isLocked: true,
        lockPin: true,
        isInternetBlocked: true,
        allowAppInstall: true,
        allowUninstall: true,
        installMode: true,
        uninstallMode: true,
        isDeviceOwner: true,
      },
    });

    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const [apps, appLimitRules, recentReqs] = await Promise.all([
      prisma.childApp.findMany({
        where: { childDeviceId: device.id, isInstalled: true },
        orderBy: { appName: "asc" },
      }),
      prisma.appLimitRule.findMany({
        where: { childDeviceId: device.id },
        orderBy: { createdAt: "desc" },
      }),
      prisma.permissionRequest.findMany({
        where: {
          childDeviceId: device.id,
          type: { in: ["APP_ACCESS", "APP_UNINSTALL", "APP_INSTALL"] },
        },
        orderBy: { createdAt: "desc" },
        take: 60,
        select: {
          type: true,
          packageName: true,
          appName: true,
          status: true,
          expiresAt: true,
          parentNote: true,
          respondedAt: true,
          createdAt: true,
        },
      }),
    ]);

    const latestStatusByPkg = new Map();
    const uninstallRequestStatusByPkg = {};
    const installUnlocks = {};
    let installRequestStatus = null;
    const nowMs = Date.now();
    for (const r of recentReqs) {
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
    } = computeEffectiveAppLists(apps, appLimitRules);

    const pendingDeleteRows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: device.id,
        pendingDelete: true,
      },
      select: { mediaId: true },
    });

    const installUnlockUntilMs = device.installUnlockUntil
      ? new Date(device.installUnlockUntil).getTime()
      : 0;
    const isInstallUnlockedNow = installUnlockUntilMs > Date.now();

    const normInstallMode =
      device.installMode === "ALLOW_ALL" ||
      device.installMode === "APPROVAL_REQUIRED" ||
      device.installMode === "BLOCK_ALL"
        ? device.installMode
        : device.allowAppInstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL";
    const normUninstallMode =
      device.uninstallMode === "ALLOW_ALL" ||
      device.uninstallMode === "APPROVAL_REQUIRED" ||
      device.uninstallMode === "BLOCK_ALL"
        ? device.uninstallMode
        : device.allowUninstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL";

    const policyPayload = {
      deviceId: device.id,
      hardwareId: device.hardwareId,
      isLocked: Boolean(device.isLocked),
      lockPin: device.lockPin || null,
      isInternetBlocked: Boolean(device.isInternetBlocked),
      preventGalleryDelete: Boolean(device.preventGalleryDelete ?? true),
      pendingDeleteGalleryIds: pendingDeleteRows.map((r) => r.mediaId),
      allowAppInstall: normInstallMode === "ALLOW_ALL",
      allowUninstall: normUninstallMode === "ALLOW_ALL",
      installMode: normInstallMode,
      uninstallMode: normUninstallMode,
      installUnlockUntilMs: isInstallUnlockedNow ? installUnlockUntilMs : 0,
      installRequestStatus,
      installUnlocks,
      isDeviceOwner: Boolean(device.isDeviceOwner),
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
      appLimitRules,
      updatedAt: new Date().toISOString(),
    };

    await cacheDevicePolicy(device.id, device.hardwareId, policyPayload);

    return res.status(200).json({
      success: true,
      cached: false,
      data: policyPayload,
    });
  } catch (error) {
    console.error("[getChildPolicyByHardwareId ERROR]:", error);
    next(error);
  }
};

/**
 * GET /api/app-management/:deviceId
 * Fetch installed apps, blocked/always-allowed lists, and time limit rules (with L1/Redis cache support).
 */
export const getDeviceAppManagement = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    await expireTemporaryAppUnlocks();

    const [apps, appLimitRules] = await Promise.all([
      prisma.childApp.findMany({
        where: { childDeviceId: device.id, isInstalled: true },
        orderBy: { appName: "asc" },
      }),
      prisma.appLimitRule.findMany({
        where: { childDeviceId: device.id },
        orderBy: { createdAt: "desc" },
      }),
    ]);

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
    } = computeEffectiveAppLists(apps, appLimitRules);

    const normInstallMode =
      device.installMode === "ALLOW_ALL" ||
      device.installMode === "APPROVAL_REQUIRED" ||
      device.installMode === "BLOCK_ALL"
        ? device.installMode
        : device.allowAppInstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL";
    const normUninstallMode =
      device.uninstallMode === "ALLOW_ALL" ||
      device.uninstallMode === "APPROVAL_REQUIRED" ||
      device.uninstallMode === "BLOCK_ALL"
        ? device.uninstallMode
        : device.allowUninstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL";

    const payload = {
      deviceId: device.id,
      hardwareId: device.hardwareId,
      isLocked: Boolean(device.isLocked),
      allowAppInstall: normInstallMode === "ALLOW_ALL",
      allowUninstall: normUninstallMode === "ALLOW_ALL",
      installMode: normInstallMode,
      uninstallMode: normUninstallMode,
      isDeviceOwner: Boolean(device.isDeviceOwner),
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
      appLimitRules,
      updatedAt: new Date().toISOString(),
    };

    await cacheDevicePolicy(device.id, device.hardwareId, payload);

    return res.status(200).json({
      success: true,
      cached: false,
      data: payload,
    });
  } catch (error) {
    console.error("[getDeviceAppManagement ERROR]:", error);
    next(error);
  }
};

/**
 * GET /api/app-management/:deviceId/usage/:packageName
 * Fetch detailed daily usage stats, hourly breakdown, and sessions for a specific app.
 */
export const getAppDetailUsage = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId, packageName } = req.params;
    const decodedPackage = decodeURIComponent(packageName);

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const now = new Date();
    const formatYmd = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`;
    const fallbackDate = formatYmd(now);
    const targetDate = String(req.query.date || fallbackDate);
    const range = String(req.query.range || "TODAY").toUpperCase();

    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
    thirtyDaysAgo.setHours(0, 0, 0, 0);

    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);
    const sevenDaysAgoStr = formatYmd(sevenDaysAgo);

    const [daySessions, monthlySessions] = await Promise.all([
      prisma.appUsageSession.findMany({
        where: {
          childDeviceId: device.id,
          packageName: decodedPackage,
          date: targetDate,
        },
        orderBy: { startTime: "desc" },
      }),
      prisma.appUsageSession.findMany({
        where: {
          childDeviceId: device.id,
          packageName: decodedPackage,
          startTime: { gte: thirtyDaysAgo },
        },
        orderBy: { startTime: "desc" },
      }),
    ]);

    // Build 30-day daily breakdown map ("YYYY-MM-DD" -> seconds & minutes)
    const getSessionSeconds = (s) => {
      if (s.startTime && s.endTime) {
        const diff = new Date(s.endTime).getTime() - new Date(s.startTime).getTime();
        if (diff >= 1000) return Math.round(diff / 1000);
      }
      return Math.max(0, (Number(s.durationMinutes) || 0) * 60);
    };

    const secondsByDate = new Map();
    let sevenDayTotalSeconds = 0;
    let thirtyDayTotalSeconds = 0;

    for (const s of monthlySessions) {
      const secs = getSessionSeconds(s);
      thirtyDayTotalSeconds += secs;
      if (s.date >= sevenDaysAgoStr) {
        sevenDayTotalSeconds += secs;
      }
      secondsByDate.set(s.date, (secondsByDate.get(s.date) || 0) + secs);
    }

    const dailyBreakdown = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const ymd = formatYmd(d);
      const label = d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
      const daySecs = secondsByDate.get(ymd) || 0;
      dailyBreakdown.push({
        date: ymd,
        label,
        minutes: Math.floor(daySecs / 60),
        seconds: daySecs,
      });
    }

    const weeklyBreakdown = dailyBreakdown.slice(-7);
    const activeRangeSessions =
      range === "30D"
        ? monthlySessions
        : range === "7D"
        ? monthlySessions.filter((s) => s.date >= sevenDaysAgoStr)
        : daySessions;

    const totalSeconds =
      range === "30D"
        ? thirtyDayTotalSeconds
        : range === "7D"
        ? sevenDayTotalSeconds
        : daySessions.reduce((sum, s) => sum + getSessionSeconds(s), 0);
    const totalMinutes = Math.floor(totalSeconds / 60);
    const sevenDayTotalMinutes = Math.floor(sevenDayTotalSeconds / 60);
    const thirtyDayTotalMinutes = Math.floor(thirtyDayTotalSeconds / 60);

    const launchCount = activeRangeSessions.length;
    const lastUsedAt =
      activeRangeSessions.length > 0
        ? activeRangeSessions[0].endTime.toISOString()
        : monthlySessions.length > 0
        ? monthlySessions[0].endTime.toISOString()
        : null;

    const dailyAverageMinutes = Math.round(sevenDayTotalMinutes / 7);
    const monthlyAverageMinutes = Math.round(thirtyDayTotalMinutes / 30);

    const slots = [
      { label: "08 AM", startHour: 0, endHour: 9, seconds: 0 },
      { label: "10 AM", startHour: 9, endHour: 11, seconds: 0 },
      { label: "12 PM", startHour: 11, endHour: 13, seconds: 0 },
      { label: "02 PM", startHour: 13, endHour: 15, seconds: 0 },
      { label: "04 PM", startHour: 15, endHour: 17, seconds: 0 },
      { label: "06 PM", startHour: 17, endHour: 19, seconds: 0 },
      { label: "08 PM", startHour: 19, endHour: 21, seconds: 0 },
      { label: "10 PM", startHour: 21, endHour: 24, seconds: 0 },
    ];

    daySessions.forEach((session) => {
      const hour = new Date(session.startTime).getHours();
      const matchedSlot = slots.find(
        (slot) => hour >= slot.startHour && hour < slot.endHour,
      );
      if (matchedSlot) {
        matchedSlot.seconds += getSessionSeconds(session);
      }
    });

    const hourlyBreakdown = slots.map(({ label, seconds }) => ({
      label,
      minutes: Math.floor(seconds / 60),
      seconds,
    }));

    const formattedSessions = activeRangeSessions.slice(0, 60).map((s) => {
      const durSecs = getSessionSeconds(s);
      return {
        id: s.id,
        date: s.date,
        startTime: new Date(s.startTime).toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        endTime: new Date(s.endTime).toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
        durationMinutes: Math.floor(durSecs / 60),
        durationSeconds: durSecs,
      };
    });

    return res.status(200).json({
      success: true,
      data: {
        totalMinutes,
        totalSeconds,
        dailyAverageMinutes,
        monthlyAverageMinutes,
        thirtyDayTotalMinutes,
        launchCount,
        lastUsedAt,
        hourlyBreakdown,
        dailyBreakdown,
        weeklyBreakdown,
        sessions: formattedSessions,
      },
    });
  } catch (error) {
    console.error("[getAppDetailUsage ERROR]:", error);
    next(error);
  }
};

export const upsertAppUsageSessionsAndBuildMaps = async (
  childDeviceId,
  sessions,
) => {
  const formattedData = sessions
    .filter((s) => s.packageName && s.startTime && s.endTime)
    .map((s) => {
      const start = new Date(s.startTime);
      const end = new Date(s.endTime);
      const durSecs = Math.max(
        1,
        Math.round((end.getTime() - start.getTime()) / 1000),
      );

      return {
        childDeviceId,
        packageName: String(s.packageName),
        startTime: start,
        endTime: end,
        durationMinutes: Math.max(1, Math.round(durSecs / 60)),
        date: getDhakaIsoDate(start),
      };
    });

  if (formattedData.length === 0) {
    return {
      syncedCount: 0,
      todayUsageByPackage: {},
      todayUsageSecondsByPackage: {},
    };
  }

  const todayDate = getDhakaIsoDate();

  await prisma.appUsageSession.createMany({
    data: formattedData,
    skipDuplicates: true,
  });

  const todayIncoming = formattedData.filter((s) => s.date === todayDate);
  if (todayIncoming.length > 0) {
    const existingToday = await prisma.appUsageSession.findMany({
      where: { childDeviceId, date: todayDate },
      select: { id: true, packageName: true, startTime: true, endTime: true },
    });
    const existingMap = new Map(
      existingToday.map((e) => [
        `${e.packageName}|${new Date(e.startTime).getTime()}`,
        e,
      ]),
    );
    const updates = [];
    for (const inc of todayIncoming) {
      const match = existingMap.get(
        `${inc.packageName}|${inc.startTime.getTime()}`,
      );
      if (match && inc.endTime.getTime() > new Date(match.endTime).getTime()) {
        updates.push(
          prisma.appUsageSession.update({
            where: { id: match.id },
            data: {
              endTime: inc.endTime,
              durationMinutes: inc.durationMinutes,
            },
          }),
        );
      }
    }
    if (updates.length > 0) {
      await Promise.all(updates);
    }
  }

  const todaySessions = await prisma.appUsageSession.findMany({
    where: { childDeviceId, date: todayDate },
    select: {
      packageName: true,
      startTime: true,
      endTime: true,
      durationMinutes: true,
    },
  });

  const { todayUsageSecondsByPackage, todayUsageByPackage } =
    aggregateTodayUsageFromSessions(todaySessions);

  return {
    syncedCount: formattedData.length,
    todayUsageByPackage,
    todayUsageSecondsByPackage,
  };
};

/**
 * POST /api/app-management/:deviceId/usage/sync
 * Receive and store usage sessions synced from the Child Android device.
 */
export const syncAppUsageSessions = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { hardwareId, sessions, currentAppPackage, currentAppName } = req.body;

    const safeSessions = Array.isArray(sessions) ? sessions : [];
    if (safeSessions.length === 0 && !currentAppPackage) {
      return res
        .status(400)
        .json({ success: false, message: "Sessions array or currentAppPackage is required" });
    }

    const device = await prisma.childDevice.findFirst({
      where: {
        id: deviceId,
        ...(hardwareId ? { hardwareId } : {}),
      },
      select: { id: true, parentId: true, hardwareId: true },
    });

    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    let currentAppPayload = null;
    if (typeof currentAppPackage === "string" && currentAppPackage.trim()) {
      currentAppPayload = {
        currentAppPackage: currentAppPackage.trim(),
        currentAppName:
          typeof currentAppName === "string" && currentAppName.trim()
            ? currentAppName.trim()
            : currentAppPackage.trim(),
        updatedAt: new Date().toISOString(),
      };
      await setRedisOrMemory(
        `child:current_app:${device.id}`,
        JSON.stringify(currentAppPayload),
        120,
      );
    }

    const { syncedCount, todayUsageByPackage, todayUsageSecondsByPackage } =
      await upsertAppUsageSessionsAndBuildMaps(device.id, safeSessions);

    if (syncedCount > 0 || currentAppPayload) {
      try {
        const io = getIO();
        const usagePayload = {
          deviceId: device.id,
          hardwareId: device.hardwareId,
          date: getDhakaIsoDate(),
          syncedCount,
          todayUsageByPackage,
          todayUsageSecondsByPackage,
          ...(currentAppPayload
            ? {
                currentAppPackage: currentAppPayload.currentAppPackage,
                currentAppName: currentAppPayload.currentAppName,
                currentAppUpdatedAt: currentAppPayload.updatedAt,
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
      } catch (err) {
        console.warn("[SOCKET WARN] parent:usage_synced:", err.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Usage sessions synced successfully",
      data: {
        syncedCount,
        todayUsageByPackage,
        todayUsageSecondsByPackage,
      },
    });
  } catch (error) {
    console.error("[syncAppUsageSessions ERROR]:", error);
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/blocked-apps
 * Condition 2: Apps in AlwaysAllowed cannot be blocked directly; must be removed from AlwaysAllowed first.
 * Condition 3: Any newly blocked app is automatically pruned from App Time Limits.
 */
export const updateBlockedApps = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const { blockedPackages = [] } = req.body;

    if (!Array.isArray(blockedPackages)) {
      return res
        .status(400)
        .json({ success: false, message: "blockedPackages must be an array" });
    }

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const installedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      select: {
        packageName: true,
        isSystemApp: true,
        isEmergencyApp: true,
        isAlwaysAllowed: true,
      },
    });

    const alwaysAllowedSet = new Set(
      installedApps
        .filter((app) => app.isAlwaysAllowed)
        .map((app) => app.packageName),
    );

    const validNonExemptPackages = new Set(
      installedApps
        .filter((app) => !isExemptSystemOrDialerApp(app))
        .map((app) => app.packageName),
    );

    const targetBlockedPackages = blockedPackages.filter(
      (pkg) => validNonExemptPackages.has(pkg) && !alwaysAllowedSet.has(pkg),
    );
    const conflictingAlwaysAllowed = blockedPackages.filter((pkg) =>
      alwaysAllowedSet.has(pkg),
    );

    if (
      blockedPackages.length > 0 &&
      targetBlockedPackages.length === 0 &&
      conflictingAlwaysAllowed.length > 0
    ) {
      return res.status(409).json({
        success: false,
        code: "REMOVE_FROM_ALWAYS_ALLOWED_FIRST",
        message: "Remove apps from Always Allowed first before blocking them.",
        conflictingPackages: conflictingAlwaysAllowed,
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.childApp.updateMany({
        where: {
          childDeviceId: device.id,
          isInstalled: true,
          isAlwaysAllowed: false,
          isSystemApp: false,
          isEmergencyApp: false,
        },
        data: { isBlocked: false },
      });

      await tx.childApp.updateMany({
        where: {
          childDeviceId: device.id,
          OR: [{ isSystemApp: true }, { isEmergencyApp: true }],
        },
        data: { isBlocked: false },
      });

      if (targetBlockedPackages.length > 0) {
        await tx.childApp.updateMany({
          where: {
            childDeviceId: device.id,
            isInstalled: true,
            isAlwaysAllowed: false,
            isSystemApp: false,
            isEmergencyApp: false,
            packageName: { in: targetBlockedPackages },
          },
          data: {
            isBlocked: true,
            temporaryUnlockUntil: null,
          },
        });
      }

      // Condition 3: Ensure blocked apps and alwaysAllowed apps are removed from any AppLimitRule
      const restrictedSet = new Set([
        ...targetBlockedPackages,
        ...alwaysAllowedSet,
      ]);
      await pruneRestrictedPackagesFromLimitRules(tx, device.id, restrictedSet);
    });

    let policyResult = null;
    try {
      const io = getIO();
      policyResult = await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        { type: "BLOCKED_APPS" },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] broadcastUpdatedDevicePolicies:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "Blocked apps updated successfully",
      data: policyResult,
    });
  } catch (error) {
    console.error("[updateBlockedApps ERROR]:", error);
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/allowed-apps
 * Condition 1: Add or remove apps in AlwaysAllowed. AlwaysAllowed apps always run unblocked.
 * Condition 2: When an app is removed from AlwaysAllowed, it remains unblocked (Standard Access)
 *              so the Parent can then block it or add an App Time Limit to it.
 * Condition 3: Any app added to AlwaysAllowed is pruned from AppLimitRules.
 */
export const updateAlwaysAllowedApps = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const { allowedPackages = [] } = req.body;

    if (!Array.isArray(allowedPackages)) {
      return res
        .status(400)
        .json({ success: false, message: "allowedPackages must be an array" });
    }

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const installedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      select: {
        packageName: true,
        isAlwaysAllowed: true,
        isBlocked: true,
      },
    });

    const installedPackageSet = new Set(
      installedApps.map((app) => app.packageName),
    );
    const validAllowedPackages = allowedPackages.filter((pkg) =>
      installedPackageSet.has(pkg),
    );
    const validAllowedSet = new Set(validAllowedPackages);

    const previouslyAlwaysAllowed = installedApps
      .filter((app) => app.isAlwaysAllowed && !validAllowedSet.has(app.packageName))
      .map((app) => app.packageName);

    await prisma.$transaction(async (tx) => {
      // Remove AlwaysAllowed flag from apps no longer in the list, keeping isBlocked: false
      // so they transition cleanly to Standard Access (eligible for Block or App Limit)
      if (previouslyAlwaysAllowed.length > 0) {
        await tx.childApp.updateMany({
          where: {
            childDeviceId: device.id,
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
          childDeviceId: device.id,
          packageName: { notIn: validAllowedPackages },
        },
        data: { isAlwaysAllowed: false },
      });

      if (validAllowedPackages.length > 0) {
        await tx.childApp.updateMany({
          where: {
            childDeviceId: device.id,
            packageName: { in: validAllowedPackages },
          },
          data: {
            isAlwaysAllowed: true,
            isBlocked: false,
          },
        });
      }

      // Condition 3: Prune any AlwaysAllowed app from active App Time Limits
      await pruneRestrictedPackagesFromLimitRules(
        tx,
        device.id,
        validAllowedSet,
      );
    });

    let policyResult = null;
    try {
      const io = getIO();
      policyResult = await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        { type: "ALLOWED_APPS" },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] broadcastUpdatedDevicePolicies:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "Always allowed apps updated successfully",
      data: policyResult,
    });
  } catch (error) {
    console.error("[updateAlwaysAllowedApps ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/:deviceId/limits
 * Condition 3: App limit can ONLY be applied to apps that are NOT in AlwaysAllowed and NOT in Blocked.
 */
export const upsertAppLimitRule = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const {
      id,
      remark,
      limitType = "TOTAL_TIME",
      dayPreset = "EVERY_DAY",
      customDays = [],
      totalMinutes = 60,
      individualLimits = {},
      downtimeStart,
      downtimeEnd,
      geofenceEnabled = false,
      geofenceName,
      geofenceAddress,
      geofenceMapUrl,
      geofenceLatitude,
      geofenceLongitude,
      geofenceRadiusMeters = 200,
      saveAsGeofencePlace = false,
      apps = [],
      targetPackages = [],
      isActive = true,
    } = req.body;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const rawPackages =
      Array.isArray(targetPackages) && targetPackages.length > 0
        ? targetPackages
        : Array.isArray(apps)
          ? apps.map((a) => a.packageName).filter(Boolean)
          : [];

    const installedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      select: {
        packageName: true,
        appName: true,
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
    } = computeEffectiveAppLists(installedApps);
    const systemProtectedSet = new Set(systemProtectedPackages);
    const blockedSet = new Set(blockedPackages);
    const alwaysSet = new Set(alwaysAllowedPackages);

    const conflictingApps = rawPackages.filter(
      (pkg) =>
        systemProtectedSet.has(pkg) ||
        blockedSet.has(pkg) ||
        alwaysSet.has(pkg),
    );

    const eligiblePackages = [...new Set(rawPackages.filter(
      (pkg) =>
        !systemProtectedSet.has(pkg) &&
        !blockedSet.has(pkg) &&
        !alwaysSet.has(pkg),
    ))];

    if (eligiblePackages.length === 0) {
      return res.status(409).json({
        success: false,
        code: "INVALID_LIMIT_TARGET_APPS",
        message:
          "App Time Limits (Priority 4) can only be set on apps not in System Protected, Always Allowed, or Blocked Apps.",
        conflictingPackages: conflictingApps,
      });
    }

    const validLimitTypes = new Set(["TOTAL_TIME", "INDIVIDUAL_TIME", "DOWNTIME"]);
    const validDayPresets = new Set(["EVERY_DAY", "MON_TO_FRI", "SAT_AND_SUN", "CUSTOMIZE"]);
    const validCustomDays = new Set(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    const validMinutes = (value) => {
      const number = Number(value);
      return Number.isInteger(number) && number >= 1 && number <= 1440;
    };
    const validTimeSlot = (value) =>
      typeof value === "string" && /^\d{1,2}:[0-5]\d\s?(AM|PM)$/i.test(value.trim());

    if (!validLimitTypes.has(limitType)) {
      return res.status(400).json({ success: false, message: "Invalid app limit type." });
    }
    if (!validDayPresets.has(dayPreset)) {
      return res.status(400).json({ success: false, message: "Invalid day preset." });
    }
    if (!validMinutes(totalMinutes)) {
      return res.status(400).json({ success: false, message: "Daily limit must be between 1 and 1440 minutes." });
    }
    if (dayPreset === "CUSTOMIZE") {
      const sanitizedCustomDays = Array.isArray(customDays)
        ? [...new Set(customDays.filter((day) => validCustomDays.has(day)))]
        : [];
      if (sanitizedCustomDays.length === 0) {
        return res.status(400).json({ success: false, message: "Choose at least one day for a custom schedule." });
      }
      customDays.splice(0, customDays.length, ...sanitizedCustomDays);
    }
    if (limitType === "DOWNTIME" && (!validTimeSlot(downtimeStart) || !validTimeSlot(downtimeEnd))) {
      return res.status(400).json({ success: false, message: "Invalid downtime start or end time." });
    }
    if (limitType === "DOWNTIME" && String(downtimeStart).trim() === String(downtimeEnd).trim()) {
      return res.status(400).json({ success: false, message: "Downtime start and end must be different." });
    }

    const sanitizedIndividualLimits =
      individualLimits && typeof individualLimits === "object"
        ? Object.fromEntries(
          Object.entries(individualLimits)
            .filter(([pkg, value]) => eligiblePackages.includes(pkg) && validMinutes(value))
            .map(([pkg, value]) => [pkg, Number(value)]),
        )
        : {};
    if (
      limitType === "INDIVIDUAL_TIME" &&
      eligiblePackages.some((pkg) => !sanitizedIndividualLimits[pkg])
    ) {
      for (const pkg of eligiblePackages) {
        if (!sanitizedIndividualLimits[pkg] && validMinutes(totalMinutes)) {
          sanitizedIndividualLimits[pkg] = Number(totalMinutes);
        }
      }
    }

    const parsedLat =
      geofenceLatitude !== undefined &&
        geofenceLatitude !== null &&
        geofenceLatitude !== "" &&
        Number.isFinite(Number(geofenceLatitude))
        ? Number(geofenceLatitude)
        : null;

    const parsedLng =
      geofenceLongitude !== undefined &&
        geofenceLongitude !== null &&
        geofenceLongitude !== "" &&
        Number.isFinite(Number(geofenceLongitude))
        ? Number(geofenceLongitude)
        : null;
    const radiusMeters = Number(geofenceRadiusMeters);
    const validGeofence =
      parsedLat !== null &&
      parsedLng !== null &&
      parsedLat >= -90 &&
      parsedLat <= 90 &&
      parsedLng >= -180 &&
      parsedLng <= 180 &&
      Number.isInteger(radiusMeters) &&
      radiusMeters >= 10 &&
      radiusMeters <= 10000;
    if (Boolean(geofenceEnabled) && !validGeofence) {
      return res.status(400).json({
        success: false,
        message: "Geofence requires valid coordinates and a radius between 10 and 10000 meters.",
      });
    }

    const resolvedMapUrl =
      geofenceMapUrl ||
      (parsedLat !== null && parsedLng !== null
        ? `https://www.google.com/maps/search/?api=1&query=${parsedLat},${parsedLng}`
        : null);

    const ruleData = {
      childDeviceId: device.id,
      remark: remark || null,
      limitType,
      dayPreset,
      customDays,
      totalMinutes: Number(totalMinutes) || 60,
      individualLimits: sanitizedIndividualLimits,
      downtimeStart: downtimeStart || null,
      downtimeEnd: downtimeEnd || null,
      geofenceEnabled: Boolean(geofenceEnabled),
      geofenceName: geofenceName || null,
      geofenceAddress: geofenceAddress || null,
      geofenceMapUrl: Boolean(geofenceEnabled) ? resolvedMapUrl : null,
      geofenceLatitude: Boolean(geofenceEnabled) ? parsedLat : null,
      geofenceLongitude: Boolean(geofenceEnabled) ? parsedLng : null,
      geofenceRadiusMeters: validGeofence ? radiusMeters : 200,
      targetPackages: eligiblePackages,
      isActive: typeof isActive === "boolean" ? isActive : true,
    };

    if (
      Boolean(geofenceEnabled) &&
      Boolean(saveAsGeofencePlace) &&
      parsedLat !== null &&
      parsedLng !== null
    ) {
      await prisma.geofencePlace
        .create({
          data: {
            childDeviceId: device.id,
            name: (geofenceName || "Saved Zone").trim(),
            address: geofenceAddress ? String(geofenceAddress).trim() : null,
            latitude: parsedLat,
            longitude: parsedLng,
            radiusMeters: Number(geofenceRadiusMeters) || 200,
            mapUrl: resolvedMapUrl,
          },
        })
        .catch(() => null);
    }

    const existingRule =
      id && !String(id).startsWith("limit_")
        ? await prisma.appLimitRule.findFirst({
          where: { id, childDeviceId: device.id },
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

    try {
      const io = getIO();
      await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        {
          type: "APP_LIMIT_UPSERTED",
          rule: savedRule,
        },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] broadcastUpdatedDevicePolicies:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "App limit rule saved successfully",
      data: savedRule,
    });
  } catch (error) {
    console.error("[upsertAppLimitRule ERROR]:", error);
    next(error);
  }
};

/**
 * PATCH /api/app-management/:deviceId/app/:packageName/policy
 * Dynamically update a single app's policy in PostgreSQL and push in real time to Child & Parent.
 * Supported actions:
 * - "ADD_ALWAYS_ALLOWED" -> sets isAlwaysAllowed=true, isBlocked=false, prunes from AppLimitRule
 * - "REMOVE_ALWAYS_ALLOWED" -> sets isAlwaysAllowed=false, isBlocked=false (Standard Access)
 * - "BLOCK" -> rejects with 409 if currently in AlwaysAllowed; otherwise sets isBlocked=true and prunes from AppLimitRule
 * - "UNBLOCK" -> sets isBlocked=false (Standard Access, eligible for App Time Limits)
 */
export const updateSingleAppPolicy = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId, packageName } = req.params;
    const decodedPkg = decodeURIComponent(packageName);
    const { action } = req.body;

    const validActions = [
      "ADD_ALWAYS_ALLOWED",
      "REMOVE_ALWAYS_ALLOWED",
      "REMOVE_ALWAYS_ALLOWED_AND_BLOCK",
      "BLOCK",
      "UNBLOCK",
    ];
    if (!validActions.includes(action)) {
      return res.status(400).json({
        success: false,
        message: `Invalid action. Must be one of: ${validActions.join(", ")}`,
      });
    }

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const targetApp = await prisma.childApp.findFirst({
      where: {
        childDeviceId: device.id,
        packageName: decodedPkg,
        isInstalled: true,
      },
    });

    if (!targetApp) {
      return res.status(404).json({
        success: false,
        message: "App not found on child device",
      });
    }

    if (isExemptSystemOrDialerApp(targetApp)) {
      return res.status(400).json({
        success: false,
        message: "Core system and emergency dialer apps are always allowed.",
      });
    }

    // Condition 2: Cannot block an app while it is in Always Allowed
    if (action === "BLOCK" && targetApp.isAlwaysAllowed) {
      return res.status(409).json({
        success: false,
        code: "REMOVE_FROM_ALWAYS_ALLOWED_FIRST",
        message:
          "This app is in Always Allowed. Remove it from Always Allowed first before blocking it.",
      });
    }

    await prisma.$transaction(async (tx) => {
      if (action === "ADD_ALWAYS_ALLOWED") {
        await tx.childApp.update({
          where: { id: targetApp.id },
          data: {
            isAlwaysAllowed: true,
            isBlocked: false,
            temporaryUnlockUntil: null,
          },
        });
        await pruneRestrictedPackagesFromLimitRules(
          tx,
          device.id,
          new Set([decodedPkg]),
        );
      } else if (action === "REMOVE_ALWAYS_ALLOWED") {
        await tx.childApp.update({
          where: { id: targetApp.id },
          data: {
            isAlwaysAllowed: false,
            isBlocked: false,
            temporaryUnlockUntil: null,
          },
        });
      } else if (action === "REMOVE_ALWAYS_ALLOWED_AND_BLOCK") {
        await tx.childApp.update({
          where: { id: targetApp.id },
          data: {
            isAlwaysAllowed: false,
            isBlocked: true,
            temporaryUnlockUntil: null,
          },
        });
        await pruneRestrictedPackagesFromLimitRules(
          tx,
          device.id,
          new Set([decodedPkg]),
        );
      } else if (action === "BLOCK") {
        await tx.childApp.update({
          where: { id: targetApp.id },
          data: {
            isBlocked: true,
            isAlwaysAllowed: false,
            temporaryUnlockUntil: null,
          },
        });
        await pruneRestrictedPackagesFromLimitRules(
          tx,
          device.id,
          new Set([decodedPkg]),
        );
      } else if (action === "UNBLOCK") {
        await tx.childApp.update({
          where: { id: targetApp.id },
          data: {
            isBlocked: false,
            temporaryUnlockUntil: null,
          },
        });
      }
    });

    let policyResult = null;
    try {
      const io = getIO();
      policyResult = await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        {
          type: "SINGLE_APP_POLICY_UPDATED",
          packageName: decodedPkg,
          action,
        },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] broadcastUpdatedDevicePolicies:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "App policy updated in database and synced to child device.",
      data: policyResult,
    });
  } catch (error) {
    console.error("[updateSingleAppPolicy ERROR]:", error);
    next(error);
  }
};

/**
 * DELETE /api/app-management/:deviceId/limits/:ruleId
 * Delete a specific App Time Limit rule.
 */
export const deleteAppLimitRule = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId, ruleId } = req.params;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    await prisma.appLimitRule.deleteMany({
      where: { id: ruleId, childDeviceId: device.id },
    });

    try {
      const io = getIO();
      await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        {
          type: "APP_LIMIT_DELETED",
          ruleId,
        },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] broadcastUpdatedDevicePolicies:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "App limit rule deleted successfully",
    });
  } catch (error) {
    console.error("[deleteAppLimitRule ERROR]:", error);
    next(error);
  }
};

/**
 * GET /api/app-management/:deviceId/limits
 * Fetch all AppLimitRules for a child device along with installed apps, usage, and GPS coordinates.
 */
export const getAppLimitRules = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const todayStr = getDhakaIsoDate();
    const [
      installedApps,
      appLimitRules,
      todaySessions,
      childCoords,
      geofencePlaces,
    ] = await Promise.all([
      prisma.childApp.findMany({
        where: { childDeviceId: device.id, isInstalled: true },
        orderBy: { appName: "asc" },
      }),
      prisma.appLimitRule.findMany({
        where: { childDeviceId: device.id },
        orderBy: { createdAt: "desc" },
      }),
      prisma.appUsageSession.findMany({
        where: { childDeviceId: device.id, date: todayStr },
        select: {
          packageName: true,
          startTime: true,
          endTime: true,
          durationMinutes: true,
        },
      }),
      prisma.childDevice.findUnique({
        where: { id: device.id },
        select: { lastLatitude: true, lastLongitude: true },
      }),
      prisma.geofencePlace.findMany({
        where: { childDeviceId: device.id },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const { todayUsageSecondsByPackage, todayUsageByPackage } =
      aggregateTodayUsageFromSessions(todaySessions);

    const {
      systemProtectedPackages,
      blockedPackages,
      alwaysAllowedPackages,
      enrichedApps,
    } = computeEffectiveAppLists(installedApps, appLimitRules);

    const appByPkg = new Map(enrichedApps.map((a) => [a.packageName, a]));
    const hydratedRules = appLimitRules.map((r) => ({
      ...r,
      apps: (r.targetPackages || [])
        .map((pkg) => appByPkg.get(pkg))
        .filter(Boolean),
    }));

    return res.status(200).json({
      success: true,
      data: {
        deviceId: device.id,
        lastLatitude: childCoords?.lastLatitude ?? null,
        lastLongitude: childCoords?.lastLongitude ?? null,
        rules: hydratedRules,
        geofencePlaces,
        installedApps: enrichedApps,
        systemProtectedPackages,
        blockedPackages,
        alwaysAllowedPackages,
        todayUsageByPackage,
        todayUsageSecondsByPackage,
      },
    });
  } catch (error) {
    console.error("[getAppLimitRules ERROR]:", error);
    next(error);
  }
};

/**
 * PATCH /api/app-management/:deviceId/limits/:ruleId/toggle
 * Toggle an AppLimitRule's isActive flag and broadcast updated policies to Child & Parent.
 */
export const toggleAppLimitRule = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId, ruleId } = req.params;
    const { isActive } = req.body;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const existing = await prisma.appLimitRule.findFirst({
      where: { id: ruleId, childDeviceId: device.id },
    });
    if (!existing) {
      return res
        .status(404)
        .json({ success: false, message: "App limit rule not found" });
    }

    const nextActive =
      typeof isActive === "boolean" ? isActive : !existing.isActive;
    const updatedRule = await prisma.appLimitRule.update({
      where: { id: existing.id },
      data: { isActive: nextActive },
    });

    try {
      const io = getIO();
      await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        {
          type: "APP_LIMIT_UPSERTED",
          rule: updatedRule,
        },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] toggleAppLimitRule:", err.message);
    }

    return res.status(200).json({
      success: true,
      data: updatedRule,
    });
  } catch (error) {
    console.error("[toggleAppLimitRule ERROR]:", error);
    next(error);
  }
};

/**
 * PATCH /api/app-management/:deviceId/protection-modes
 * Parent updates Global App Installation & Uninstallation protection modes:
 * ALLOW_ALL | APPROVAL_REQUIRED | BLOCK_ALL
 */
export const updateProtectionModes = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const { installMode, uninstallMode } = req.body;

    const validModes = ["ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL"];
    const normalizedInstall = installMode;
    const normalizedUninstall = uninstallMode;

    if (normalizedInstall && !validModes.includes(normalizedInstall)) {
      return res.status(400).json({
        success: false,
        message: `Invalid installMode. Allowed: ${validModes.join(", ")}`,
      });
    }
    if (normalizedUninstall && !validModes.includes(normalizedUninstall)) {
      return res.status(400).json({
        success: false,
        message: `Invalid uninstallMode. Allowed: ${validModes.join(", ")}`,
      });
    }

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, unbound: true, message: "Child device not found" });
    }

    const nextInstallMode =
      normalizedInstall ||
      (device.installMode && validModes.includes(device.installMode)
        ? device.installMode
        : device.allowAppInstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL");
    const nextUninstallMode =
      normalizedUninstall ||
      (device.uninstallMode && validModes.includes(device.uninstallMode)
        ? device.uninstallMode
        : device.allowUninstall
          ? "ALLOW_ALL"
          : "BLOCK_ALL");

    await prisma.$transaction(async (tx) => {
      await tx.childDevice.update({
        where: { id: device.id },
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

      if (nextInstallMode === "BLOCK_ALL") {
        await tx.permissionRequest.updateMany({
          where: {
            childDeviceId: device.id,
            type: "APP_INSTALL",
            status: { in: ["PENDING", "APPROVED"] },
          },
          data: { status: "EXPIRED" },
        });
      } else if (nextInstallMode !== "APPROVAL_REQUIRED") {
        await tx.permissionRequest.updateMany({
          where: {
            childDeviceId: device.id,
            type: "APP_INSTALL",
            status: "APPROVED",
          },
          data: { status: "EXPIRED" },
        });
      }

      if (nextUninstallMode === "BLOCK_ALL") {
        await tx.childApp.updateMany({
          where: { childDeviceId: device.id },
          data: { uninstallUnlockUntil: null },
        });
        await tx.permissionRequest.updateMany({
          where: {
            childDeviceId: device.id,
            type: "APP_UNINSTALL",
            status: { in: ["PENDING", "APPROVED"] },
          },
          data: { status: "EXPIRED" },
        });
      } else if (nextUninstallMode !== "APPROVAL_REQUIRED") {
        // When Parent switches to BLOCK_ALL or APPROVAL_REQUIRED, reset any old temporary uninstall unlocks
        await tx.childApp.updateMany({
          where: { childDeviceId: device.id },
          data: { uninstallUnlockUntil: null },
        });
        await tx.permissionRequest.updateMany({
          where: {
            childDeviceId: device.id,
            type: "APP_UNINSTALL",
            status: "APPROVED",
          },
          data: { status: "EXPIRED" },
        });
      }
    });

    let policyResult = null;
    try {
      const io = getIO();
      // Zero-downtime lightweight push (same pattern as child:remote_control) before heavy DB policy broadcast
      const fastModePayload = {
        deviceId: device.id,
        hardwareId: device.hardwareId,
        installMode: nextInstallMode,
        uninstallMode: nextUninstallMode,
        allowAppInstall: nextInstallMode === "ALLOW_ALL",
        allowUninstall: nextUninstallMode === "ALLOW_ALL",
      };
      io.to(`device:${device.id}`).emit("child:protection_modes", fastModePayload);
      io.to(`child_${device.hardwareId}`).emit("child:protection_modes", fastModePayload);

      policyResult = await broadcastUpdatedDevicePolicies(
        io,
        device.id,
        parentId,
        device.hardwareId,
        {
          type: "APP_MANAGEMENT_POLICY_UPDATED",
          installMode: nextInstallMode,
          uninstallMode: nextUninstallMode,
        },
      );

      io.to(`device:${device.id}`).emit(
        "APP_MANAGEMENT_POLICY_UPDATED",
        policyResult,
      );
      io.to(`child_${device.hardwareId}`).emit(
        "APP_MANAGEMENT_POLICY_UPDATED",
        policyResult,
      );
      io.to(`parent:${parentId}`).emit(
        "APP_MANAGEMENT_POLICY_UPDATED",
        policyResult,
      );
      io.to(`parent_${parentId}`).emit(
        "APP_MANAGEMENT_POLICY_UPDATED",
        policyResult,
      );
    } catch (err) {
      console.warn("[SOCKET WARN] updateProtectionModes:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "App installation & uninstallation protection modes updated.",
      data: policyResult,
    });
  } catch (error) {
    console.error("[updateProtectionModes ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/device-owner-status
 * Child native module reports whether Device Owner (DevicePolicyManager) is provisioned.
 */
export const reportDeviceOwnerStatus = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, isDeviceOwner } = req.body;
    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId or childDeviceId is required.",
      });
    }

    const device = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true, hardwareId: true, parentId: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    await prisma.childDevice.update({
      where: { id: device.id },
      data: { isDeviceOwner: Boolean(isDeviceOwner) },
    });

    return res.status(200).json({
      success: true,
      isDeviceOwner: Boolean(isDeviceOwner),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Helper: Extract latitude and longitude from a Google Maps URL, geo: URI, or raw "lat, lng" text.
 */
export const extractCoordinatesFromGoogleMapsInput = (rawText = "") => {
  const input = String(rawText || "").trim();
  if (!input) return null;

  const isValidLatLng = (lat, lng) =>
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  // 1. Google Maps !3dLAT!4dLNG pin marker
  const pinMatch = input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (isValidLatLng(lat, lng)) return { latitude: lat, longitude: lng };
  }

  // 2. Google Maps @LAT,LNG viewport / place URL
  const atMatch = input.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidLatLng(lat, lng)) return { latitude: lat, longitude: lng };
  }

  // 3. Query params: ?q=LAT,LNG or ?query=LAT,LNG or ll=LAT,LNG or center=LAT,LNG
  const queryMatch = input.match(
    /(?:q|query|ll|center|daddr|saddr)=(-?\d+(?:\.\d+)?)(?:%2C|,|\s)+(-?\d+(?:\.\d+)?)/i,
  );
  if (queryMatch) {
    const lat = Number(queryMatch[1]);
    const lng = Number(queryMatch[2]);
    if (isValidLatLng(lat, lng)) return { latitude: lat, longitude: lng };
  }

  // 4. Plain "23.8103, 90.4125" or geo:23.8103,90.4125
  const pairMatch = input.match(
    /(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/,
  );
  if (pairMatch) {
    const lat = Number(pairMatch[1]);
    const lng = Number(pairMatch[2]);
    if (isValidLatLng(lat, lng)) return { latitude: lat, longitude: lng };
  }

  return null;
};

/**
 * POST /api/app-management/:deviceId/geofences/resolve-map-link
 * Resolves a Google Maps link (including shortened maps.app.goo.gl links) or coordinate string into { latitude, longitude, mapUrl }.
 */
export const resolveGoogleMapsGeofenceLink = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const { mapInput } = req.body;

    if (!mapInput || !String(mapInput).trim()) {
      return res.status(400).json({
        success: false,
        message: "Please provide a Google Maps link or coordinates.",
      });
    }

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    const raw = String(mapInput).trim();
    let coords = extractCoordinatesFromGoogleMapsInput(raw);
    let finalUrl = raw;

    if (!coords && /^https?:\/\//i.test(raw)) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(raw, {
          method: "GET",
          redirect: "follow",
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36",
          },
        });
        clearTimeout(timeout);
        if (resp?.url) {
          finalUrl = resp.url;
          coords = extractCoordinatesFromGoogleMapsInput(resp.url);
        }
        if (!coords) {
          const html = await resp.text();
          coords = extractCoordinatesFromGoogleMapsInput(html);
        }
      } catch {
        // Ignore network errors
      }
    }

    if (!coords) {
      return res.status(422).json({
        success: false,
        message:
          "Could not extract GPS coordinates from this link. Long-press a spot in Google Maps to copy coordinates (e.g. 23.8103, 90.4125) or paste a full Google Maps pin link.",
      });
    }

    const canonicalMapUrl = `https://www.google.com/maps/search/?api=1&query=${coords.latitude},${coords.longitude}`;

    return res.status(200).json({
      success: true,
      data: {
        latitude: coords.latitude,
        longitude: coords.longitude,
        mapUrl: /^https?:\/\//i.test(finalUrl) ? finalUrl : canonicalMapUrl,
        googleMapsPinUrl: canonicalMapUrl,
      },
    });
  } catch (error) {
    console.error("[resolveGoogleMapsGeofenceLink ERROR]:", error);
    next(error);
  }
};

/**
 * GET /api/app-management/:deviceId/geofences
 * List all saved GeofencePlaces for a child device + child's latest GPS coordinates.
 */
export const getDeviceGeofencePlaces = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    const [places, childCoords] = await Promise.all([
      prisma.geofencePlace.findMany({
        where: { childDeviceId: device.id },
        orderBy: { createdAt: "desc" },
      }),
      prisma.childDevice.findUnique({
        where: { id: device.id },
        select: { lastLatitude: true, lastLongitude: true, lastSyncedAt: true },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        deviceId: device.id,
        lastLatitude: childCoords?.lastLatitude ?? null,
        lastLongitude: childCoords?.lastLongitude ?? null,
        lastSyncedAt: childCoords?.lastSyncedAt ?? null,
        geofencePlaces: places,
      },
    });
  } catch (error) {
    console.error("[getDeviceGeofencePlaces ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/:deviceId/geofences
 * Create or update a saved GeofencePlace (from Google Maps coordinates, link, or child's live GPS).
 */
export const createDeviceGeofencePlace = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId } = req.params;
    const {
      id,
      name,
      address,
      latitude,
      longitude,
      radiusMeters = 200,
      mapUrl,
    } = req.body;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    let parsedLat = Number(latitude);
    let parsedLng = Number(longitude);

    if ((!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) && mapUrl) {
      const extracted = extractCoordinatesFromGoogleMapsInput(mapUrl);
      if (extracted) {
        parsedLat = extracted.latitude;
        parsedLng = extracted.longitude;
      }
    }

    if (
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude (-90..90) and longitude (-180..180) are required.",
      });
    }

    const cleanName = String(name || "Saved Geofence Zone").trim();
    const cleanRadius = Math.max(50, Math.min(5000, Number(radiusMeters) || 200));
    const resolvedMapUrl =
      mapUrl && String(mapUrl).trim()
        ? String(mapUrl).trim()
        : `https://www.google.com/maps/search/?api=1&query=${parsedLat},${parsedLng}`;

    const place = id
      ? await prisma.geofencePlace.update({
          where: { id },
          data: {
            name: cleanName,
            address: address ? String(address).trim() : null,
            latitude: parsedLat,
            longitude: parsedLng,
            radiusMeters: cleanRadius,
            mapUrl: resolvedMapUrl,
          },
        })
      : await prisma.geofencePlace.create({
          data: {
            childDeviceId: device.id,
            name: cleanName,
            address: address ? String(address).trim() : null,
            latitude: parsedLat,
            longitude: parsedLng,
            radiusMeters: cleanRadius,
            mapUrl: resolvedMapUrl,
          },
        });

    try {
      const io = getIO();
      io.to(`parent:${parentId}`).emit("GEOFENCE_PLACE_UPSERTED", {
        deviceId: device.id,
        place,
      });
      io.to(`parent_${parentId}`).emit("GEOFENCE_PLACE_UPSERTED", {
        deviceId: device.id,
        place,
      });
    } catch {
      // Non-fatal
    }

    return res.status(200).json({
      success: true,
      message: "Geofence location saved successfully.",
      data: place,
    });
  } catch (error) {
    console.error("[createDeviceGeofencePlace ERROR]:", error);
    next(error);
  }
};

/**
 * DELETE /api/app-management/:deviceId/geofences/:placeId
 * Delete a saved GeofencePlace.
 */
export const deleteDeviceGeofencePlace = async (req, res, next) => {
  try {
    const parentId = getAuthenticatedParentId(req);
    if (!parentId) {
      return res
        .status(401)
        .json({ success: false, message: "Unauthorized: Parent ID missing" });
    }

    const { deviceId, placeId } = req.params;
    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    await prisma.geofencePlace.deleteMany({
      where: { id: placeId, childDeviceId: device.id },
    });

    try {
      const io = getIO();
      io.to(`parent:${parentId}`).emit("GEOFENCE_PLACE_DELETED", {
        deviceId: device.id,
        placeId,
      });
      io.to(`parent_${parentId}`).emit("GEOFENCE_PLACE_DELETED", {
        deviceId: device.id,
        placeId,
      });
    } catch {
      // Non-fatal
    }

    return res.status(200).json({
      success: true,
      message: "Geofence location deleted.",
    });
  } catch (error) {
    console.error("[deleteDeviceGeofencePlace ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/child-location
 * Child device reports its latest GPS coordinates (latitude, longitude) so Parent can view or use it for Geofencing.
 */
export const reportChildGpsLocation = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, latitude, longitude } = req.body;
    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId or childDeviceId is required.",
      });
    }

    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid latitude and longitude are required.",
      });
    }

    const device = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true, hardwareId: true, parentId: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    await prisma.childDevice.update({
      where: { id: device.id },
      data: {
        lastLatitude: lat,
        lastLongitude: lng,
        lastSyncedAt: new Date(),
      },
    });

    try {
      const io = getIO();
      const locPayload = {
        deviceId: device.id,
        hardwareId: device.hardwareId,
        lastLatitude: lat,
        lastLongitude: lng,
        updatedAt: new Date().toISOString(),
      };
      io.to(`parent:${device.parentId}`).emit("parent:location_updated", locPayload);
      io.to(`parent_${device.parentId}`).emit("parent:location_updated", locPayload);
    } catch {
      // Non-fatal
    }

    return res.status(200).json({
      success: true,
      data: { lastLatitude: lat, lastLongitude: lng },
    });
  } catch (error) {
    console.error("[reportChildGpsLocation ERROR]:", error);
    next(error);
  }
};
