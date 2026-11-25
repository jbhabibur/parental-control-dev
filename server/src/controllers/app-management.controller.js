import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";

/**
 * Helper: Safely extract authenticated Parent ID regardless of middleware property name.
 */
const getAuthenticatedParentId = (req) => {
  return req.user?.id || req.parent?.id || req.userId || req.parentId;
};

/**
 * Helper: Safely broadcast socket events without crashing REST responses.
 */
const safeEmitToDevice = (device, eventName, payload) => {
  try {
    const io = getIO();
    io.to(`device:${device.id}`).emit(eventName, payload);
    if (device.hardwareId) {
      io.to(`child_${device.hardwareId}`).emit(eventName, payload);
    }
  } catch (err) {
    console.warn(`[SOCKET WARN] Could not emit ${eventName}:`, err.message);
  }
};

/**
 * Verify that the authenticated parent owns the target child device.
 */
const verifyDeviceOwnership = async (parentId, deviceId) => {
  if (!parentId || !deviceId) return null;
  return prisma.childDevice.findFirst({
    where: { id: deviceId, parentId },
    select: { id: true, hardwareId: true, parentId: true, deviceName: true },
  });
};

/**
 * GET /api/app-management/:deviceId
 * Fetch installed apps, blocked/always-allowed lists, and time limit rules.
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
        .json({ success: false, message: "Child device not found" });
    }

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

    const { blockedPackages, allowedPackages, alwaysAllowedPackages } =
      computeEffectiveAppLists(apps);

    return res.status(200).json({
      success: true,
      data: {
        deviceId: device.id,
        apps,
        blockedPackages,
        allowedPackages,
        alwaysAllowedPackages,
        appLimitRules,
      },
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
        .json({ success: false, message: "Child device not found" });
    }

    const now = new Date();
    const fallbackDate = `${now.getFullYear()}-${String(
      now.getMonth() + 1,
    ).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const targetDate = req.query.date || fallbackDate;

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const [daySessions, recentSessions] = await Promise.all([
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
          startTime: { gte: sevenDaysAgo },
        },
        select: { durationMinutes: true },
      }),
    ]);

    const totalMinutes = daySessions.reduce(
      (sum, s) => sum + s.durationMinutes,
      0,
    );
    const launchCount = daySessions.length;
    const lastUsedAt =
      daySessions.length > 0 ? daySessions[0].endTime.toISOString() : null;

    const total7DaysMinutes = recentSessions.reduce(
      (sum, s) => sum + s.durationMinutes,
      0,
    );
    const dailyAverageMinutes = Math.round(total7DaysMinutes / 7);

    const slots = [
      { label: "08 AM", startHour: 0, endHour: 9, minutes: 0 },
      { label: "10 AM", startHour: 9, endHour: 11, minutes: 0 },
      { label: "12 PM", startHour: 11, endHour: 13, minutes: 0 },
      { label: "02 PM", startHour: 13, endHour: 15, minutes: 0 },
      { label: "04 PM", startHour: 15, endHour: 17, minutes: 0 },
      { label: "06 PM", startHour: 17, endHour: 19, minutes: 0 },
      { label: "08 PM", startHour: 19, endHour: 21, minutes: 0 },
      { label: "10 PM", startHour: 21, endHour: 24, minutes: 0 },
    ];

    daySessions.forEach((session) => {
      const hour = new Date(session.startTime).getHours();
      const matchedSlot = slots.find(
        (slot) => hour >= slot.startHour && hour < slot.endHour,
      );
      if (matchedSlot) {
        matchedSlot.minutes += session.durationMinutes;
      }
    });

    const hourlyBreakdown = slots.map(({ label, minutes }) => ({
      label,
      minutes,
    }));

    const formattedSessions = daySessions.map((s) => ({
      id: s.id,
      startTime: new Date(s.startTime).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      endTime: new Date(s.endTime).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      }),
      durationMinutes: s.durationMinutes,
    }));

    return res.status(200).json({
      success: true,
      data: {
        totalMinutes,
        dailyAverageMinutes,
        launchCount,
        lastUsedAt,
        hourlyBreakdown,
        sessions: formattedSessions,
      },
    });
  } catch (error) {
    console.error("[getAppDetailUsage ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/:deviceId/usage/sync
 * Receive and store usage sessions synced from the Child Android device.
 */
export const syncAppUsageSessions = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { hardwareId, sessions } = req.body;

    if (!Array.isArray(sessions) || sessions.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Sessions array is required" });
    }

    const device = await prisma.childDevice.findFirst({
      where: {
        id: deviceId,
        ...(hardwareId ? { hardwareId } : {}),
      },
      select: { id: true, parentId: true },
    });

    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    const formattedData = sessions
      .filter((s) => s.packageName && s.startTime && s.endTime)
      .map((s) => {
        const start = new Date(s.startTime);
        const yyyy = start.getFullYear();
        const mm = String(start.getMonth() + 1).padStart(2, "0");
        const dd = String(start.getDate()).padStart(2, "0");

        return {
          childDeviceId: device.id,
          packageName: s.packageName,
          startTime: start,
          endTime: new Date(s.endTime),
          durationMinutes: Math.max(
            1,
            Math.round(Number(s.durationMinutes) || 1),
          ),
          date: `${yyyy}-${mm}-${dd}`,
        };
      });

    if (formattedData.length > 0) {
      await prisma.appUsageSession.createMany({
        data: formattedData,
        skipDuplicates: true,
      });

      try {
        const io = getIO();
        io.to(`parent:${device.parentId}`).emit("parent:usage_synced", {
          deviceId: device.id,
          syncedCount: formattedData.length,
        });
      } catch (err) {
        console.warn("[SOCKET WARN] parent:usage_synced:", err.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Usage sessions synced successfully",
      data: { syncedCount: formattedData.length },
    });
  } catch (error) {
    console.error("[syncAppUsageSessions ERROR]:", error);
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/blocked-apps
 * Update blocked apps for non-exempt, non-AlwaysAllowed apps.
 * Rejects attempts to directly block apps currently in AlwaysAllowed.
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
        .json({ success: false, message: "Child device not found" });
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

    const conflictingAlwaysAllowed = blockedPackages.filter((pkg) =>
      alwaysAllowedSet.has(pkg),
    );

    if (conflictingAlwaysAllowed.length > 0) {
      return res.status(409).json({
        success: false,
        code: "REMOVE_FROM_ALWAYS_ALLOWED_FIRST",
        message: "Remove apps from Always Allowed first before blocking them.",
        conflictingPackages: conflictingAlwaysAllowed,
      });
    }

    const validNonExemptPackages = new Set(
      installedApps
        .filter((app) => !isExemptSystemOrDialerApp(app))
        .map((app) => app.packageName),
    );

    const targetBlockedPackages = blockedPackages.filter((pkg) =>
      validNonExemptPackages.has(pkg),
    );

    await prisma.$transaction([
      // Unblock non-exempt, non-always-allowed apps before applying new blocked list
      prisma.childApp.updateMany({
        where: {
          childDeviceId: device.id,
          isInstalled: true,
          isAlwaysAllowed: false,
          isSystemApp: false,
          isEmergencyApp: false,
        },
        data: { isBlocked: false },
      }),
      // Guarantee emergency/dialer/system apps stay unblocked
      prisma.childApp.updateMany({
        where: {
          childDeviceId: device.id,
          OR: [{ isSystemApp: true }, { isEmergencyApp: true }],
        },
        data: { isBlocked: false },
      }),
      ...(targetBlockedPackages.length > 0
        ? [
            prisma.childApp.updateMany({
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
              },
            }),
          ]
        : []),
    ]);

    const updatedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      orderBy: { appName: "asc" },
    });

    const {
      blockedPackages: effectiveBlocked,
      allowedPackages: effectiveAllowed,
      alwaysAllowedPackages: effectiveAlwaysAllowed,
    } = computeEffectiveAppLists(updatedApps);

    safeEmitToDevice(device, "child:rules_updated", {
      type: "BLOCKED_APPS",
      blockedPackages: effectiveBlocked,
      allowedPackages: effectiveAllowed,
      alwaysAllowedPackages: effectiveAlwaysAllowed,
    });

    return res.status(200).json({
      success: true,
      message: "Blocked apps updated successfully",
      data: {
        blockedPackages: effectiveBlocked,
        allowedPackages: effectiveAllowed,
        alwaysAllowedPackages: effectiveAlwaysAllowed,
      },
    });
  } catch (error) {
    console.error("[updateBlockedApps ERROR]:", error);
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/allowed-apps
 * Add or remove apps in AlwaysAllowed. Apps in AlwaysAllowed are never blocked.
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
        .json({ success: false, message: "Child device not found" });
    }

    const installedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      select: { packageName: true },
    });

    const installedPackageSet = new Set(
      installedApps.map((app) => app.packageName),
    );
    const validAllowedPackages = allowedPackages.filter((pkg) =>
      installedPackageSet.has(pkg),
    );

    await prisma.$transaction([
      prisma.childApp.updateMany({
        where: { childDeviceId: device.id },
        data: { isAlwaysAllowed: false },
      }),
      ...(validAllowedPackages.length > 0
        ? [
            prisma.childApp.updateMany({
              where: {
                childDeviceId: device.id,
                packageName: { in: validAllowedPackages },
              },
              data: {
                isAlwaysAllowed: true,
                isBlocked: false,
              },
            }),
          ]
        : []),
    ]);

    const updatedApps = await prisma.childApp.findMany({
      where: { childDeviceId: device.id, isInstalled: true },
      orderBy: { appName: "asc" },
    });

    const {
      blockedPackages: effectiveBlocked,
      allowedPackages: effectiveAllowed,
      alwaysAllowedPackages: effectiveAlwaysAllowed,
    } = computeEffectiveAppLists(updatedApps);

    safeEmitToDevice(device, "child:rules_updated", {
      type: "ALLOWED_APPS",
      blockedPackages: effectiveBlocked,
      allowedPackages: effectiveAllowed,
      alwaysAllowedPackages: effectiveAlwaysAllowed,
    });

    return res.status(200).json({
      success: true,
      message: "Always allowed apps updated successfully",
      data: {
        blockedPackages: effectiveBlocked,
        allowedPackages: effectiveAllowed,
        alwaysAllowedPackages: effectiveAlwaysAllowed,
      },
    });
  } catch (error) {
    console.error("[updateAlwaysAllowedApps ERROR]:", error);
    next(error);
  }
};

/**
 * POST /api/app-management/:deviceId/limits
 * Create or update an App Time Limit / Downtime / Geofence rule.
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
      geofenceRadiusMeters = 200,
      apps = [],
      targetPackages = [],
    } = req.body;

    const device = await verifyDeviceOwnership(parentId, deviceId);
    if (!device) {
      return res
        .status(404)
        .json({ success: false, message: "Child device not found" });
    }

    const resolvedPackages =
      Array.isArray(targetPackages) && targetPackages.length > 0
        ? targetPackages
        : Array.isArray(apps)
          ? apps.map((a) => a.packageName).filter(Boolean)
          : [];

    const ruleData = {
      childDeviceId: device.id,
      remark: remark || null,
      limitType,
      dayPreset,
      customDays,
      totalMinutes: Number(totalMinutes) || 60,
      individualLimits,
      downtimeStart: downtimeStart || null,
      downtimeEnd: downtimeEnd || null,
      geofenceEnabled: Boolean(geofenceEnabled),
      geofenceName: geofenceName || null,
      geofenceRadiusMeters: Number(geofenceRadiusMeters) || 200,
      targetPackages: resolvedPackages,
      isActive: true,
    };

    const existingRule = id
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

    safeEmitToDevice(device, "child:rules_updated", {
      type: "APP_LIMIT_UPSERTED",
      rule: savedRule,
    });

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
        .json({ success: false, message: "Child device not found" });
    }

    await prisma.appLimitRule.deleteMany({
      where: { id: ruleId, childDeviceId: device.id },
    });

    safeEmitToDevice(device, "child:rules_updated", {
      type: "APP_LIMIT_DELETED",
      ruleId,
    });

    return res.status(200).json({
      success: true,
      message: "App limit rule deleted successfully",
    });
  } catch (error) {
    console.error("[deleteAppLimitRule ERROR]:", error);
    next(error);
  }
};
