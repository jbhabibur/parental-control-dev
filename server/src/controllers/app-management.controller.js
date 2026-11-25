import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

/**
 * Verify that the authenticated parent owns the target child device.
 */
const verifyDeviceOwnership = async (parentId, deviceId) => {
  return prisma.childDevice.findFirst({
    where: { id: deviceId, parentId },
    select: { id: true, hardwareId: true, parentId: true, deviceName: true },
  });
};

/**
 * GET /api/app-management/:deviceId
 * Fetch installed apps, blocked/always-allowed lists, and active time limit rules.
 */
export const getDeviceAppManagement = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    return res.status(200).json({
      success: true,
      data: {
        deviceId: device.id,
        apps,
        blockedPackages: apps
          .filter((a) => a.isBlocked)
          .map((a) => a.packageName),
        allowedPackages: apps
          .filter((a) => a.isAlwaysAllowed)
          .map((a) => a.packageName),
        appLimitRules,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/app-management/:deviceId/usage/:packageName
 * Fetch detailed daily usage stats, hourly breakdown, and sessions for a specific app.
 */
export const getAppDetailUsage = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    // 7 days ago threshold for daily average calculation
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

    // Map sessions into 2-hour buckets matching AppDetailUsageScreen chart slots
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

      const io = getIO();
      io.to(`parent:${device.parentId}`).emit("parent:usage_synced", {
        deviceId: device.id,
        syncedCount: formattedData.length,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Usage sessions synced successfully",
      data: { syncedCount: formattedData.length },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/blocked-apps
 * Replace the blocked apps list for a child device and broadcast in real time.
 */
export const updateBlockedApps = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    await prisma.$transaction([
      prisma.childApp.updateMany({
        where: { childDeviceId: device.id },
        data: { isBlocked: false },
      }),
      ...(blockedPackages.length > 0
        ? [
            prisma.childApp.updateMany({
              where: {
                childDeviceId: device.id,
                packageName: { in: blockedPackages },
              },
              data: {
                isBlocked: true,
                isAlwaysAllowed: false, // Prevent conflict between blocked & always allowed
              },
            }),
          ]
        : []),
    ]);

    const io = getIO();
    io.to(`device:${device.id}`).emit("child:rules_updated", {
      type: "BLOCKED_APPS",
      blockedPackages,
    });

    return res.status(200).json({
      success: true,
      message: "Blocked apps updated successfully",
      data: { blockedPackages },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/app-management/:deviceId/allowed-apps
 * Replace the always-allowed apps list for a child device and broadcast in real time.
 */
export const updateAlwaysAllowedApps = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    await prisma.$transaction([
      prisma.childApp.updateMany({
        where: { childDeviceId: device.id },
        data: { isAlwaysAllowed: false },
      }),
      ...(allowedPackages.length > 0
        ? [
            prisma.childApp.updateMany({
              where: {
                childDeviceId: device.id,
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

    const io = getIO();
    io.to(`device:${device.id}`).emit("child:rules_updated", {
      type: "ALLOWED_APPS",
      allowedPackages,
    });

    return res.status(200).json({
      success: true,
      message: "Always allowed apps updated successfully",
      data: { allowedPackages },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/app-management/:deviceId/limits
 * Create or update an App Time Limit / Downtime / Geofence rule.
 */
export const upsertAppLimitRule = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    const io = getIO();
    io.to(`device:${device.id}`).emit("child:rules_updated", {
      type: "APP_LIMIT_UPSERTED",
      rule: savedRule,
    });

    return res.status(200).json({
      success: true,
      message: "App limit rule saved successfully",
      data: savedRule,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/app-management/:deviceId/limits/:ruleId
 * Delete a specific App Time Limit rule.
 */
export const deleteAppLimitRule = async (req, res, next) => {
  try {
    const parentId = req.user.id;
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

    const io = getIO();
    io.to(`device:${device.id}`).emit("child:rules_updated", {
      type: "APP_LIMIT_DELETED",
      ruleId,
    });

    return res.status(200).json({
      success: true,
      message: "App limit rule deleted successfully",
    });
  } catch (error) {
    next(error);
  }
};
