import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";

// @desc    Check if a physical device is already locked to a role (PARENT or CHILD)
// @route   GET /api/device/role/:hardwareId
export const checkDeviceRole = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;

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

      return res.status(200).json({
        success: true,
        isRegistered: true,
        role: "CHILD",
        deviceModel: record.deviceModel,
        child,
      });
    }

    return res.status(200).json({
      success: true,
      isRegistered: true,
      role: record.role,
      deviceModel: record.deviceModel,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Verify child device session & hardwareId on app launch (auto-recovers session if cleared)
// @route   POST /api/device/verify-child
export const verifyChildDevice = async (req, res, next) => {
  try {
    const { hardwareId, sessionToken } = req.body;

    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId is required.",
      });
    }

    // 1. Check DeviceRegistry first (1-Device-1-Role enforcement)
    const registry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (registry?.role === "PARENT") {
      return res.status(200).json({
        success: true,
        isPaired: false,
        role: "PARENT",
      });
    }

    // 2. Find ChildDevice by hardwareId
    const child = await prisma.childDevice.findUnique({
      where: { hardwareId },
    });

    if (!child) {
      return res.status(200).json({
        success: true,
        isPaired: false,
        role: null,
      });
    }

    const hasValidSession = Boolean(
      sessionToken && child.sessionToken && child.sessionToken === sessionToken,
    );
    const resolvedSessionToken = hasValidSession
      ? child.sessionToken
      : crypto.randomBytes(32).toString("hex");

    const activeChild = await prisma.childDevice.update({
      where: { id: child.id },
      data: {
        sessionToken: resolvedSessionToken,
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

    return res.status(200).json({
      success: true,
      isPaired: true,
      role: "CHILD",
      sessionToken: resolvedSessionToken,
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
    next(error);
  }
};

// @desc    Unbind a child device from the parent account & release child role lock
// @route   DELETE /api/device/:childDeviceId/unbind
export const unbindChildDevice = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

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
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (parentId && childDevice.parentId !== parentId) {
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

    try {
      const io = req.app.get("io") || getIO();
      const eventPayload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
      };

      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
      io.to(`child_${childDevice.hardwareId}`).emit(
        "child:unbound",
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
    next(error);
  }
};

// @desc    Child device reports disabled/missing permissions & alerts Parent in real-time
// @route   POST /api/device/permission-status
export const reportMissingPermissions = async (req, res, next) => {
  try {
    const { hardwareId, sessionToken, missingPermissions = [] } = req.body;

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
        sessionToken: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (
      sessionToken &&
      childDevice.sessionToken &&
      childDevice.sessionToken !== sessionToken
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid child device session token.",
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
    next(error);
  }
};
