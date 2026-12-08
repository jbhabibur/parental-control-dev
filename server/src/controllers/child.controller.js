import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";

const dbg = (tag, data = null) => {
  if (data !== null) {
    console.log(`[DBG][CHILD_CTRL][${tag}]`, data);
  } else {
    console.log(`[DBG][CHILD_CTRL][${tag}]`);
  }
};

// @desc    Check if a physical device is already locked to a role (PARENT or CHILD)
// @route   GET /api/device/role/:hardwareId
export const checkDeviceRole = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;
    dbg("checkDeviceRole:start", { hardwareId });

    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "Hardware ID parameter is required.",
      });
    }

    const record = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (!record) {
      dbg("checkDeviceRole:unregistered", { hardwareId });
      return res.status(200).json({
        success: true,
        isRegistered: false,
        role: null,
      });
    }

    if (record.role === "CHILD") {
      const child = await prisma.childDevice.findUnique({
        where: { hardwareId },
      });

      const isBound = Boolean(child && child.parentId && child.isBound !== false);
      dbg("checkDeviceRole:child", {
        hardwareId,
        childId: child?.id || null,
        parentId: child?.parentId || null,
        isBound,
      });

      return res.status(200).json({
        success: true,
        isRegistered: isBound,
        role: isBound ? "CHILD" : null,
        deviceModel: record.deviceModel,
        child: isBound ? child : null,
      });
    }

    dbg("checkDeviceRole:other", { hardwareId, role: record.role });
    return res.status(200).json({
      success: true,
      isRegistered: true,
      role: record.role,
      deviceModel: record.deviceModel,
    });
  } catch (error) {
    console.error("[checkDeviceRole ERROR]:", error);
    next(error);
  }
};

// @desc    Verify child device binding purely by hardwareId until parent unbinds
// @route   POST /api/device/verify-child
export const verifyChildDevice = async (req, res, next) => {
  try {
    const { hardwareId } = req.body;
    dbg("verifyChildDevice:start", { hardwareId });

    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId is required.",
      });
    }

    const registry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (registry?.role === "PARENT") {
      dbg("verifyChildDevice:parent_role", { hardwareId });
      return res.status(200).json({
        success: true,
        isPaired: false,
        role: "PARENT",
      });
    }

    const child = await prisma.childDevice.findUnique({
      where: { hardwareId },
    });

    if (!child || !child.parentId || child.isBound === false) {
      dbg("verifyChildDevice:unbound", {
        hardwareId,
        childId: child?.id || null,
        parentId: child?.parentId || null,
        isBound: child?.isBound ?? null,
      });
      return res.status(200).json({
        success: true,
        isPaired: false,
        code: "DEVICE_UNBOUND",
        role: "CHILD",
        child: null,
      });
    }

    const activeChild = await prisma.childDevice.update({
      where: { id: child.id },
      data: {
        isActive: true,
        lastSyncedAt: new Date(),
      },
    });

    const installedApps = await prisma.childApp.findMany({
      where: { childDeviceId: activeChild.id, isInstalled: true },
      select: {
        packageName: true,
        isSystemApp: true,
        isEmergencyApp: true,
        isBlocked: true,
        isAlwaysAllowed: true,
      },
    });

    const { blockedPackages, allowedPackages, alwaysAllowedPackages } =
      computeEffectiveAppLists(installedApps);

    dbg("verifyChildDevice:paired", {
      hardwareId,
      childId: activeChild.id,
      parentId: activeChild.parentId,
      isBound: activeChild.isBound,
    });

    return res.status(200).json({
      success: true,
      isPaired: true,
      role: "CHILD",
      child: activeChild,
      policy: {
        isLocked: Boolean(activeChild.isLocked),
        allowAppInstall: Boolean(activeChild.allowAppInstall),
        allowUninstall: Boolean(activeChild.allowUninstall),
        installUnlockUntil: activeChild.installUnlockUntil || null,
        blockedPackages,
        allowedPackages,
        alwaysAllowedPackages,
      },
    });
  } catch (error) {
    console.error("[verifyChildDevice ERROR]:", error);
    next(error);
  }
};

// @desc    Unbind a child device from the parent account & release child role lock
// @route   DELETE /api/device/:childDeviceId/unbind
export const unbindChildDevice = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    dbg("unbindChildDevice:hit", {
      url: req.originalUrl,
      childDeviceId,
      parentId,
      params: req.params,
      body: req.body,
    });

    if (!childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "childDeviceId parameter is required.",
      });
    }

    const childDevice = await prisma.childDevice.findUnique({
      where: { id: childDeviceId },
    });

    if (!childDevice) {
      dbg("unbindChildDevice:not_found", { childDeviceId });
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (parentId && childDevice.parentId !== parentId) {
      dbg("unbindChildDevice:forbidden", {
        childDeviceId,
        requestParentId: parentId,
        actualParentId: childDevice.parentId,
      });
      return res.status(403).json({
        success: false,
        message: "Unauthorized to unbind this child device.",
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.permissionRequest.deleteMany({
        where: { childDeviceId: childDevice.id },
      });

      await tx.appUsageSession.deleteMany({
        where: { childDeviceId: childDevice.id },
      });

      await tx.appLimitRule.deleteMany({
        where: { childDeviceId: childDevice.id },
      });

      await tx.childApp.deleteMany({
        where: { childDeviceId: childDevice.id },
      });

      await tx.childDevice.delete({
        where: { id: childDevice.id },
      });

      await tx.deviceRegistry.deleteMany({
        where: {
          hardwareId: childDevice.hardwareId,
          role: "CHILD",
        },
      });
    });

    dbg("unbindChildDevice:emitted", {
      childDeviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      parentId: childDevice.parentId,
    });

    try {
      const io = req.app.get("io") || getIO();
      const eventPayload = {
        id: childDevice.id,
        deviceId: childDevice.id,
        childDeviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        parentId: childDevice.parentId || null,
        reason: "UNBOUND_BY_PARENT",
        action: "UNBOUND",
        redirectTo: "PAIRING_CODE_SCREEN",
        safeBrowserAction: "FORCE_LOGOUT",
      };

      const rooms = [
        `device:${childDevice.id}`,
        `child_${childDevice.hardwareId}`,
        `child:${childDevice.hardwareId}`,
        `hardware:${childDevice.hardwareId}`,
      ];

      for (const room of rooms) {
        io.to(room).emit("child:unbound", eventPayload);
        io.to(room).emit("device:unbound", eventPayload);
        io.to(room).emit("safebrowser:force_logout", eventPayload);
      }

      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit unbind event:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Child device unbound successfully.",
      unboundDeviceId: childDevice.id,
    });
  } catch (error) {
    console.error("[unbindChildDevice ERROR]:", error);
    next(error);
  }
};

// @desc    Child device reports disabled/missing permissions & alerts Parent in real-time
// @route   POST /api/device/permission-status
export const reportMissingPermissions = async (req, res, next) => {
  try {
    const { hardwareId, missingPermissions = [] } = req.body;
    dbg("reportMissingPermissions:start", {
      hardwareId,
      missingCount: Array.isArray(missingPermissions) ? missingPermissions.length : 0,
    });

    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId is required.",
      });
    }

    const childDevice = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        parentId: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const normalizedMissing = Array.isArray(missingPermissions)
      ? missingPermissions
      : [];

    const alertPayload = {
      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      deviceName: childDevice.deviceName,
      category: "permissions",
      missingPermissions: normalizedMissing,
      missingPermissionsCount: normalizedMissing.length,
      timestamp: new Date().toISOString(),
    };

    try {
      const io = req.app.get("io") || getIO();
      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:permission_off",
        alertPayload,
      );
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:permission_off",
        alertPayload,
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit parent:permission_off:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Permission status reported to parent.",
      missingCount: normalizedMissing.length,
    });
  } catch (error) {
    console.error("[reportMissingPermissions ERROR]:", error);
    next(error);
  }
};