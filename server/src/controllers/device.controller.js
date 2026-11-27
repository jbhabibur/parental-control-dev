import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO, broadcastUpdatedDevicePolicies } from "../config/socket.js";
import { invalidateDevicePolicyCache } from "../utils/policy-cache.util.js";
import {
  recordScreenEvent,
  getScreenEvents,
  saveGalleryPhotos,
  getGalleryPhotos,
  clearDeviceLiveData,
} from "../utils/live-store.util.js";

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
      role: record.role, // "PARENT"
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

    // 2. Find ChildDevice by hardwareId (ignore online/offline isActive flag)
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

    // 3. Validate Session + HardwareId
    if (sessionToken && child.sessionToken === sessionToken) {
      const activeChild = await prisma.childDevice.update({
        where: { id: child.id },
        data: { isActive: true },
      });

      return res.status(200).json({
        success: true,
        isPaired: true,
        role: "CHILD",
        sessionToken: activeChild.sessionToken,
        child: activeChild,
      });
    }

    // 4. Auto-recover session if hardwareId is valid & bound, but local session was cleared/missing
    const activeSessionToken = crypto.randomBytes(32).toString("hex");
    const updatedChild = await prisma.childDevice.update({
      where: { id: child.id },
      data: {
        sessionToken: activeSessionToken,
        isActive: true,
      },
    });

    return res.status(200).json({
      success: true,
      isPaired: true,
      role: "CHILD",
      sessionToken: activeSessionToken,
      child: updatedChild,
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

    clearDeviceLiveData(childDevice.id);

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

// @desc    Child reports screen ON/OFF event in real time -> alerts Parent
// @route   POST /api/device/screen-event
export const reportScreenEvent = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, state, timestamp } = req.body;
    if ((!hardwareId && !childDeviceId) || !state) {
      return res.status(400).json({
        success: false,
        message: "hardwareId/childDeviceId and state (ON/OFF) are required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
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
        unbound: true,
        message: "Child device not found.",
      });
    }

    const updated = recordScreenEvent(childDevice.id, {
      state,
      timestamp,
      deviceName: childDevice.deviceName,
    });

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        isScreenOn: updated.isScreenOn,
        lastChangedAt: updated.lastChangedAt,
        event: updated.latestEvent,
      };
      io.to(`parent_${childDevice.parentId}`).emit("parent:screen_event", payload);
      io.to(`parent:${childDevice.parentId}`).emit("parent:screen_event", payload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit parent:screen_event:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      isScreenOn: updated.isScreenOn,
      event: updated.latestEvent,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent fetches screen ON/OFF history for a child device
// @route   GET /api/device/:childDeviceId/screen-events
export const getDeviceScreenEvents = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: { id: true, deviceName: true },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const screenData = getScreenEvents(childDevice.id);
    return res.status(200).json({
      success: true,
      data: screenData,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Child syncs recent gallery photo thumbnails
// @route   POST /api/device/gallery-sync
export const syncDeviceGallery = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, photos } = req.body;
    if ((!hardwareId && !childDeviceId) || !Array.isArray(photos)) {
      return res.status(400).json({
        success: false,
        message: "hardwareId/childDeviceId and photos array are required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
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
        unbound: true,
        message: "Child device not found.",
      });
    }

    const saved = saveGalleryPhotos(childDevice.id, photos);

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        total: saved.photos.length,
        updatedAt: saved.updatedAt,
        preview: saved.photos.slice(0, 6),
      };
      io.to(`parent_${childDevice.parentId}`).emit("parent:gallery_updated", payload);
      io.to(`parent:${childDevice.parentId}`).emit("parent:gallery_updated", payload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit parent:gallery_updated:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      totalSynced: saved.photos.length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent fetches synced gallery photos for a child device
// @route   GET /api/device/:childDeviceId/gallery
export const getDeviceGallery = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: { id: true, deviceName: true },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const gallery = getGalleryPhotos(childDevice.id);
    return res.status(200).json({
      success: true,
      data: gallery,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent toggles Screen ON/OFF (lock) and Internet ON/OFF on child device
// @route   POST /api/device/:childDeviceId/remote-controls
export const updateDeviceRemoteControls = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;
    const { isLocked, isInternetBlocked, screenAction } = req.body;

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        deviceName: true,
        isLocked: true,
        isInternetBlocked: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const updateData = {};
    if (typeof isLocked === "boolean") {
      updateData.isLocked = isLocked;
    } else if (screenAction === "OFF") {
      updateData.isLocked = true;
    } else if (screenAction === "ON") {
      updateData.isLocked = false;
    }

    if (typeof isInternetBlocked === "boolean") {
      updateData.isInternetBlocked = isInternetBlocked;
    }

    const updated = await prisma.childDevice.update({
      where: { id: childDevice.id },
      data: updateData,
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        isLocked: true,
        isInternetBlocked: true,
      },
    });

    await invalidateDevicePolicyCache(updated.id, updated.hardwareId);

    try {
      const io = req.app.get("io") || getIO();
      const controlPayload = {
        deviceId: updated.id,
        hardwareId: updated.hardwareId,
        isLocked: Boolean(updated.isLocked),
        isInternetBlocked: Boolean(updated.isInternetBlocked),
        screenAction:
          screenAction ||
          (typeof isLocked === "boolean" ? (isLocked ? "OFF" : "ON") : null),
      };

      io.to(`device:${updated.id}`).emit("child:remote_control", controlPayload);
      io.to(`child_${updated.hardwareId}`).emit(
        "child:remote_control",
        controlPayload,
      );

      await broadcastUpdatedDevicePolicies(
        io,
        updated.id,
        updated.parentId,
        updated.hardwareId,
        { type: "REMOTE_CONTROLS_UPDATED" },
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit child:remote_control:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      data: {
        deviceId: updated.id,
        isLocked: Boolean(updated.isLocked),
        isInternetBlocked: Boolean(updated.isInternetBlocked),
      },
    });
  } catch (error) {
    next(error);
  }
};
