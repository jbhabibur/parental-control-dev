import crypto from "crypto";
import fs from "fs";
import path from "path";
import { prisma } from "../config/database.js";
import { getIO, broadcastUpdatedDevicePolicies } from "../config/socket.js";
import { invalidateDevicePolicyCache } from "../config/redis.js";
import {
  recordScreenEvent,
  getScreenEvents,
  saveGalleryPhotos,
  saveDevicePermissionStatus,
  getDevicePermissionStatus,
  clearDeviceLiveData,
} from "../utils/live-store.util.js";

const dbg = (tag, data = null) => {
  if (data !== null) {
    console.log(`[DBG][DEVICE_CTRL][${tag}]`, data);
  } else {
    console.log(`[DBG][DEVICE_CTRL][${tag}]`);
  }
};

const emitChildUnboundEvents = (req, childDevice, reason = "UNBOUND_BY_PARENT") => {
  dbg("emitChildUnboundEvents", {
    childDeviceId: childDevice?.id || null,
    hardwareId: childDevice?.hardwareId || null,
    parentId: childDevice?.parentId || null,
    reason,
  });
  clearDeviceLiveData(childDevice.id);
  invalidateDevicePolicyCache(childDevice.id, childDevice.hardwareId).catch(() => { });

  try {
    const io = req.app.get("io") || getIO();
    if (!io) return;

    const eventPayload = {
      id: childDevice.id,
      deviceId: childDevice.id,
      childDeviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      parentId: childDevice.parentId || null,
      reason,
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

    if (childDevice.parentId) {
      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:device_unbound",
        eventPayload,
      );
    }
  } catch (socketError) {
    console.error(
      "[SOCKET] Failed to emit unbind event:",
      socketError.message,
    );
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
      return res.status(200).json({
        success: true,
        isRegistered: false,
        role: null,
      });
    }

    if (record.role === "CHILD") {
      const child = await prisma.childDevice.findUnique({
        where: { hardwareId },
        select: {
          id: true,
          hardwareId: true,
          deviceName: true,
          deviceModel: true,
          parentId: true,
          isActive: true,
          isBound: true,
        },
      });

      const isBound = Boolean(child && child.parentId && child.isBound !== false);

      return res.status(200).json({
        success: true,
        isRegistered: isBound,
        role: isBound ? "CHILD" : null,
        deviceModel: record.deviceModel,
        child: isBound ? child : null,
      });
    }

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
    const bearerToken = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7).trim()
      : "";
    const providedSessionToken = req.body?.sessionToken || bearerToken;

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
      return res.status(200).json({
        success: true,
        isPaired: false,
        code: "DEVICE_UNBOUND",
        role: "CHILD",
        child: null,
      });
    }

    if (
      providedSessionToken &&
      child.sessionToken !== providedSessionToken
    ) {
      return res.status(401).json({
        success: false,
        code: "CHILD_SESSION_INVALID",
        message: "Child session is invalid. Verify the device binding again.",
      });
    }

    let activeChild = await prisma.childDevice.update({
      where: { id: child.id },
      data: { isActive: true },
    });
    if (!activeChild.sessionToken) {
      const generatedToken = crypto.randomBytes(32).toString("hex");
      await prisma.childDevice.updateMany({
        where: { id: child.id, sessionToken: null, isBound: true },
        data: { sessionToken: generatedToken },
      });
      activeChild = await prisma.childDevice.findUniqueOrThrow({
        where: { id: child.id },
      });
    }
    const {
      sessionToken: _sessionToken,
      safeBrowserToken: _safeBrowserToken,
      lockPin: _lockPin,
      fcmToken: _fcmToken,
      ...safeChild
    } = activeChild;

    return res.status(200).json({
      success: true,
      isPaired: true,
      role: "CHILD",
      sessionToken: activeChild.sessionToken,
      child: safeChild,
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

      await tx.childApp.deleteMany({
        where: { childDeviceId: childDevice.id },
      });

      await tx.childDevice.delete({
        where: { id: childDevice.id },
      });

      await tx.bindingCode.deleteMany({
        where: {
          parentId: childDevice.parentId,
          verifiedHardwareId: childDevice.hardwareId,
          consumedAt: null,
        },
      });

      await tx.deviceRegistry.deleteMany({
        where: {
          hardwareId: childDevice.hardwareId,
          role: "CHILD",
        },
      });
    });

    emitChildUnboundEvents(req, childDevice, "UNBOUND_BY_PARENT");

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

const REQUIRED_PERMISSION_DEFS = [
  { key: "overlay", code: "OVERLAY", label: "Display Over Other Apps", reason: "Display Over Other Apps permission is disabled on the child device." },
  { key: "accessibility", code: "ACCESSIBILITY", label: "Accessibility Service", reason: "Accessibility Service is disabled on the child device." },
  { key: "usageStats", code: "USAGE_STATS", label: "Usage Access", reason: "Usage Access permission is disabled on the child device." },
  { key: "batteryOptimization", code: "BATTERY", label: "Unrestricted Battery", reason: "Battery optimization exemption is disabled on the child device." },
  { key: "notifications", code: "NOTIFICATIONS", label: "Notifications", reason: "Notification permission is disabled on the child device." },
  { key: "camera", code: "CAMERA", label: "Camera", reason: "Camera permission is disabled on the child device." },
  { key: "location", code: "LOCATION", label: "Location", reason: "Location permission is disabled on the child device." },
  { key: "callLog", code: "CALL_LOG", label: "Call Logs", reason: "Call Log permission is disabled on the child device." },
  { key: "sms", code: "SMS", label: "SMS", reason: "SMS permission is disabled on the child device." },
  { key: "deviceAdmin", code: "DEVICE_ADMIN", label: "Device Admin", reason: "Device Admin protection is deactivated on the child device." },
];

// @desc    Child device reports disabled/missing permissions & alerts Parent in real-time
// @route   POST /api/device/permission-status
export const reportMissingPermissions = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, permissions = null, missingPermissions = [] } = req.body;
    dbg("reportMissingPermissions:start", {
      hardwareId,
      childDeviceId,
      hasPermissionsObj: Boolean(permissions),
    });

    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId or childDeviceId is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: hardwareId ? { hardwareId } : { id: childDeviceId },
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        parentId: true,
        isDeviceOwner: true,
      },
    });

    if (!childDevice) {
      dbg("reportMissingPermissions:device_not_found", { hardwareId, childDeviceId });
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const normalizedPermissions =
      permissions && typeof permissions === "object"
        ? {
          overlay: Boolean(permissions.overlay ?? permissions.canDrawOverlays),
          accessibility: Boolean(permissions.accessibility ?? permissions.canAccessibility),
          usageStats: Boolean(permissions.usageStats ?? permissions.canUsageStats),
          batteryOptimization: Boolean(
            permissions.batteryOptimization ?? permissions.isBatteryOptimizationIgnored,
          ),
          notifications: Boolean(
            permissions.notifications ?? permissions.canPostNotifications,
          ),
          camera: Boolean(permissions.camera ?? permissions.canCamera),
          location: Boolean(permissions.location ?? permissions.canLocation),
          callLog: Boolean(permissions.callLog ?? permissions.canCallLog),
          sms: Boolean(permissions.sms ?? permissions.canSms),
          deviceAdmin: Boolean(permissions.deviceAdmin ?? permissions.isDeviceAdmin),
          deviceOwner: Boolean(
            permissions.deviceOwner ?? permissions.isDeviceOwner ?? childDevice.isDeviceOwner,
          ),
        }
        : null;

    let normalizedMissing = Array.isArray(missingPermissions)
      ? missingPermissions
      : [];

    if (normalizedPermissions && normalizedMissing.length === 0) {
      normalizedMissing = REQUIRED_PERMISSION_DEFS.filter(
        (def) => !normalizedPermissions[def.key],
      ).map((def) => ({
        key: def.code,
        permKey: def.key,
        label: def.label,
        reason: def.reason,
      }));
    }

    const saved = saveDevicePermissionStatus(childDevice.id, {
      permissions: normalizedPermissions,
      missingPermissions: normalizedMissing,
      missingPermissionsCount: normalizedMissing.length,
    });

    await prisma.childDevice
      .update({
        where: { id: childDevice.id },
        data: { permissionsGranted: normalizedMissing.length === 0 },
      })
      .catch(() => null);

    const alertPayload = {
      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      deviceName: childDevice.deviceName,
      category: "permissions",
      permissions: saved?.permissions || normalizedPermissions,
      missingPermissions: normalizedMissing,
      missingPermissionsCount: normalizedMissing.length,
      updatedAt: saved?.updatedAt || new Date().toISOString(),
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
      data: saved,
    });
  } catch (error) {
    console.error("[reportMissingPermissions ERROR]:", error);
    next(error);
  }
};

// @desc    Parent fetches latest full permission status for a child device
// @route   GET /api/device/:childDeviceId/permissions-status
export const getChildDevicePermissionsStatus = async (req, res, next) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    const { childDeviceId } = req.params;

    const childDevice = await prisma.childDevice.findFirst({
      where: { id: childDeviceId, parentId },
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        permissionsGranted: true,
        isDeviceOwner: true,
        lastSyncedAt: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const stored = getDevicePermissionStatus(childDevice.id);

    return res.status(200).json({
      success: true,
      data: {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        permissionsGranted: childDevice.permissionsGranted,
        isDeviceOwner: Boolean(childDevice.isDeviceOwner),
        permissions: stored.permissions,
        missingPermissions: stored.missingPermissions,
        missingPermissionsCount: stored.missingPermissionsCount,
        updatedAt: stored.updatedAt,
        lastSyncedAt: childDevice.lastSyncedAt,
      },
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

const GALLERY_STORAGE_ROOT = path.resolve(process.cwd(), ".data", "gallery");

const saveMediaFileToDisk = (childDeviceId, mediaId, base64Data, mimeType = "image/jpeg") => {
  try {
    if (!base64Data) return null;
    const cleanBase64 = String(base64Data).replace(/^data:[^;]+;base64,/, "");
    const dir = path.join(GALLERY_STORAGE_ROOT, String(childDeviceId));
    fs.mkdirSync(dir, { recursive: true });
    const safeId = String(mediaId).replace(/[^a-zA-Z0-9_-]/g, "_");
    const ext = String(mimeType).includes("video") ? "mp4" : "jpg";
    const fullPath = path.join(dir, `${safeId}.${ext}`);
    fs.writeFileSync(fullPath, Buffer.from(cleanBase64, "base64"));
    return fullPath;
  } catch (err) {
    console.error("[GALLERY] Failed to save media file:", err.message);
    return null;
  }
};

const removeMediaFileFromDisk = (filePath) => {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.error("[GALLERY] Failed to unlink media file:", err.message);
  }
};

const mapGalleryRow = (row) => ({
  id: row.mediaId,
  filename: row.filename,
  mediaType: row.mediaType || "IMAGE",
  mimeType: row.mimeType || "image/jpeg",
  takenAt: Number(row.takenAt || 0),
  width: row.width || 0,
  height: row.height || 0,
  durationMs: Number(row.durationMs || 0),
  fileSize: Number(row.fileSize || 0),
  thumbnailBase64: row.thumbnailBase64,
  hasHighRes: Boolean(row.highResBase64 || row.filePath),
  fileUrl:
    row.filePath || row.highResBase64
      ? `/api/device/${row.childDeviceId}/gallery/${encodeURIComponent(row.mediaId)}/file`
      : null,
});

// @desc    Child syncs recent gallery photo thumbnails (and optional high-res)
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

    const validPhotos = photos
      .filter((p) => p && p.id && p.thumbnailBase64)
      .slice(0, 60);

    const existingRows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        mediaId: { in: validPhotos.map((p) => String(p.id)) },
      },
      select: {
        mediaId: true,
        deletedAt: true,
        pendingDelete: true,
        highResBase64: true,
        filePath: true,
      },
    });
    const existingByMediaId = new Map(existingRows.map((r) => [r.mediaId, r]));

    for (const p of validPhotos) {
      const mediaId = String(p.id);
      const existing = existingByMediaId.get(mediaId);
      if (existing && (existing.deletedAt || existing.pendingDelete)) {
        continue;
      }

      const takenAtBig = BigInt(Math.max(0, Math.floor(Number(p.takenAt || Date.now()))));
      const mediaType = String(p.mediaType || "IMAGE").toUpperCase() === "VIDEO" ? "VIDEO" : "IMAGE";
      const mimeType = String(
        p.mimeType || (mediaType === "VIDEO" ? "video/mp4" : "image/jpeg"),
      );
      const durationMs = Math.max(0, Math.floor(Number(p.durationMs || 0)));
      const fileSize = Math.max(0, Math.floor(Number(p.fileSize || 0)));
      const highRes =
        typeof p.highResBase64 === "string" && p.highResBase64.length > 0
          ? p.highResBase64
          : undefined;
      const diskPath =
        highRes && !existing?.filePath
          ? saveMediaFileToDisk(childDevice.id, mediaId, highRes, mimeType)
          : existing?.filePath || undefined;

      await prisma.childGalleryPhoto.upsert({
        where: {
          childDeviceId_mediaId: {
            childDeviceId: childDevice.id,
            mediaId,
          },
        },
        create: {
          childDeviceId: childDevice.id,
          mediaId,
          filename: String(
            p.filename || (mediaType === "VIDEO" ? `video_${mediaId}.mp4` : `photo_${mediaId}.jpg`),
          ),
          mediaType,
          mimeType,
          takenAt: takenAtBig,
          width: Number(p.width || 0),
          height: Number(p.height || 0),
          durationMs,
          fileSize,
          thumbnailBase64: String(p.thumbnailBase64),
          ...(highRes ? { highResBase64: highRes } : {}),
          ...(diskPath ? { filePath: diskPath } : {}),
        },
        update: {
          filename: String(
            p.filename || (mediaType === "VIDEO" ? `video_${mediaId}.mp4` : `photo_${mediaId}.jpg`),
          ),
          mediaType,
          mimeType,
          takenAt: takenAtBig,
          width: Number(p.width || 0),
          height: Number(p.height || 0),
          durationMs,
          fileSize,
          thumbnailBase64: String(p.thumbnailBase64),
          ...(highRes && !existing?.highResBase64 ? { highResBase64: highRes } : {}),
          ...(diskPath && !existing?.filePath ? { filePath: diskPath } : {}),
        },
      });
    }

    const activeRows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        deletedAt: null,
        pendingDelete: false,
      },
      orderBy: { takenAt: "desc" },
      take: 60,
    });

    const pendingDeletes = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        pendingDelete: true,
      },
      select: { mediaId: true },
    });

    const mapped = activeRows.map(mapGalleryRow);
    const updatedAt = new Date().toISOString();
    saveGalleryPhotos(childDevice.id, mapped);

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        total: mapped.length,
        updatedAt,
        preview: mapped.slice(0, 6),
      };
      io.to(`parent_${childDevice.parentId}`).emit("parent:gallery_updated", payload);
      io.to(`parent:${childDevice.parentId}`).emit("parent:gallery_updated", payload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit parent:gallery_updated:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      totalSynced: mapped.length,
      pendingDeleteMediaIds: pendingDeletes.map((d) => d.mediaId),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Child uploads high-resolution image for a specific photo
// @route   POST /api/device/gallery-highres
export const uploadGalleryHighRes = async (req, res, next) => {
  try {
    const {
      hardwareId,
      childDeviceId,
      mediaId,
      highResBase64,
      mediaType,
      mimeType,
      durationMs,
      fileSize,
    } = req.body;
    if ((!hardwareId && !childDeviceId) || !mediaId || !highResBase64) {
      return res.status(400).json({
        success: false,
        message: "hardwareId/childDeviceId, mediaId, and highResBase64 are required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true, parentId: true },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const existing = await prisma.childGalleryPhoto.findUnique({
      where: {
        childDeviceId_mediaId: {
          childDeviceId: childDevice.id,
          mediaId: String(mediaId),
        },
      },
      select: { mediaType: true, mimeType: true },
    });

    const resolvedType =
      String(mediaType || existing?.mediaType || "IMAGE").toUpperCase() === "VIDEO"
        ? "VIDEO"
        : "IMAGE";
    const resolvedMime = String(
      mimeType || existing?.mimeType || (resolvedType === "VIDEO" ? "video/mp4" : "image/jpeg"),
    );
    const diskPath = saveMediaFileToDisk(
      childDevice.id,
      mediaId,
      highResBase64,
      resolvedMime,
    );

    await prisma.childGalleryPhoto.updateMany({
      where: {
        childDeviceId: childDevice.id,
        mediaId: String(mediaId),
        deletedAt: null,
      },
      data: {
        highResBase64: String(highResBase64),
        mediaType: resolvedType,
        mimeType: resolvedMime,
        ...(durationMs !== undefined ? { durationMs: Number(durationMs || 0) } : {}),
        ...(fileSize !== undefined ? { fileSize: Number(fileSize || 0) } : {}),
        ...(diskPath ? { filePath: diskPath } : {}),
      },
    });

    const fileUrl = `/api/device/${childDevice.id}/gallery/${encodeURIComponent(String(mediaId))}/file`;

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: childDevice.id,
        mediaId: String(mediaId),
        mediaType: resolvedType,
        mimeType: resolvedMime,
        fileUrl,
        highResBase64: String(highResBase64),
      };
      io.to(`parent_${childDevice.parentId}`).emit("parent:gallery_highres_ready", payload);
      io.to(`parent:${childDevice.parentId}`).emit("parent:gallery_highres_ready", payload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit parent:gallery_highres_ready:", socketError.message);
    }

    return res.status(200).json({ success: true, fileUrl });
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
      select: {
        id: true,
        deviceName: true,
        preventGalleryDelete: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const rows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        deletedAt: null,
        pendingDelete: false,
      },
      orderBy: { takenAt: "desc" },
      take: 60,
    });

    return res.status(200).json({
      success: true,
      data: {
        updatedAt: rows[0]?.updatedAt?.toISOString() || null,
        preventGalleryDelete: Boolean(childDevice.preventGalleryDelete),
        photos: rows.map(mapGalleryRow),
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent requests or fetches high-resolution version of a gallery photo
// @route   GET /api/device/:childDeviceId/gallery/:mediaId/highres
export const getDeviceGalleryHighRes = async (req, res, next) => {
  try {
    const { childDeviceId, mediaId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: { id: true, hardwareId: true },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const photo = await prisma.childGalleryPhoto.findUnique({
      where: {
        childDeviceId_mediaId: {
          childDeviceId: childDevice.id,
          mediaId: String(mediaId),
        },
      },
      select: {
        mediaId: true,
        mediaType: true,
        mimeType: true,
        durationMs: true,
        fileSize: true,
        highResBase64: true,
        filePath: true,
        deletedAt: true,
      },
    });

    if (!photo || photo.deletedAt) {
      return res.status(404).json({ success: false, message: "Photo not found." });
    }

    const fileUrl = `/api/device/${childDevice.id}/gallery/${encodeURIComponent(photo.mediaId)}/file`;

    if (photo.highResBase64 || (photo.filePath && fs.existsSync(photo.filePath))) {
      return res.status(200).json({
        success: true,
        data: {
          mediaId: photo.mediaId,
          mediaType: photo.mediaType || "IMAGE",
          mimeType: photo.mimeType || "image/jpeg",
          durationMs: Number(photo.durationMs || 0),
          fileSize: Number(photo.fileSize || 0),
          fileUrl,
          highResBase64: photo.highResBase64 || null,
          status: "READY",
        },
      });
    }

    try {
      const io = req.app.get("io") || getIO();
      const reqPayload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        mediaId: String(mediaId),
      };
      io.to(`child_${childDevice.hardwareId}`).emit("child:request_gallery_highres", reqPayload);
      io.to(`device_${childDevice.hardwareId}`).emit("child:request_gallery_highres", reqPayload);
      io.to(`child_${childDevice.id}`).emit("child:request_gallery_highres", reqPayload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit child:request_gallery_highres:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      data: {
        mediaId: photo.mediaId,
        highResBase64: null,
        status: "REQUESTED",
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent deletes one or more gallery photos (from server + child device)
// @route   POST /api/device/:childDeviceId/gallery/delete
export const deleteDeviceGalleryPhotos = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const { mediaIds } = req.body;
    const parentId = req.user?.id || req.parent?.id;

    if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "mediaIds array is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: { id: true, hardwareId: true, deviceName: true, parentId: true },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const normalizedIds = mediaIds.map((id) => String(id));
    const toDeleteRows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        mediaId: { in: normalizedIds },
      },
      select: { filePath: true },
    });
    for (const r of toDeleteRows) {
      if (r.filePath) {
        removeMediaFileFromDisk(r.filePath);
      }
    }

    await prisma.childGalleryPhoto.updateMany({
      where: {
        childDeviceId: childDevice.id,
        mediaId: { in: normalizedIds },
      },
      data: {
        pendingDelete: true,
        deletedAt: new Date(),
        highResBase64: null,
        filePath: null,
      },
    });

    const remainingRows = await prisma.childGalleryPhoto.findMany({
      where: {
        childDeviceId: childDevice.id,
        deletedAt: null,
        pendingDelete: false,
      },
      orderBy: { takenAt: "desc" },
      take: 60,
    });

    const mapped = remainingRows.map(mapGalleryRow);
    saveGalleryPhotos(childDevice.id, mapped);

    try {
      const io = req.app.get("io") || getIO();
      const delPayload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        mediaIds: normalizedIds,
      };
      io.to(`child_${childDevice.hardwareId}`).emit("child:delete_gallery_photos", delPayload);
      io.to(`device_${childDevice.hardwareId}`).emit("child:delete_gallery_photos", delPayload);
      io.to(`child_${childDevice.id}`).emit("child:delete_gallery_photos", delPayload);

      const parentPayload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        total: mapped.length,
        updatedAt: new Date().toISOString(),
        preview: mapped.slice(0, 6),
      };
      io.to(`parent_${childDevice.parentId}`).emit("parent:gallery_updated", parentPayload);
      io.to(`parent:${childDevice.parentId}`).emit("parent:gallery_updated", parentPayload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit gallery delete events:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      deletedCount: normalizedIds.length,
      remainingTotal: mapped.length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent deletes a single gallery item by mediaId
// @route   DELETE /api/device/:childDeviceId/gallery/:mediaId
export const deleteSingleGalleryMedia = async (req, res, next) => {
  req.body = {
    ...(req.body || {}),
    mediaIds: [String(req.params.mediaId)],
  };
  return deleteDeviceGalleryPhotos(req, res, next);
};

// @desc    Stream full-resolution gallery image or video binary
// @route   GET /api/device/:childDeviceId/gallery/:mediaId/file
export const streamDeviceGalleryMediaFile = async (req, res, next) => {
  try {
    const { childDeviceId, mediaId } = req.params;
    const photo = await prisma.childGalleryPhoto.findUnique({
      where: {
        childDeviceId_mediaId: {
          childDeviceId: String(childDeviceId),
          mediaId: String(mediaId),
        },
      },
      select: {
        mediaId: true,
        mediaType: true,
        mimeType: true,
        highResBase64: true,
        thumbnailBase64: true,
        filePath: true,
        deletedAt: true,
      },
    });

    if (!photo || photo.deletedAt) {
      return res.status(404).json({ success: false, message: "Media not found." });
    }

    const contentType =
      photo.mimeType || (photo.mediaType === "VIDEO" ? "video/mp4" : "image/jpeg");

    let buffer = null;
    if (photo.filePath && fs.existsSync(photo.filePath)) {
      buffer = fs.readFileSync(photo.filePath);
    } else if (photo.highResBase64) {
      const clean = String(photo.highResBase64).replace(/^data:[^;]+;base64,/, "");
      buffer = Buffer.from(clean, "base64");
    } else if (photo.thumbnailBase64) {
      const clean = String(photo.thumbnailBase64).replace(/^data:[^;]+;base64,/, "");
      buffer = Buffer.from(clean, "base64");
    }

    if (!buffer) {
      return res.status(404).json({ success: false, message: "Media content unavailable." });
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.status(200).end(buffer);
  } catch (error) {
    next(error);
  }
};

// @desc    Child confirms gallery photos were deleted on device
// @route   POST /api/device/gallery-delete-confirm
export const confirmGalleryDelete = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, mediaIds } = req.body;
    if ((!hardwareId && !childDeviceId) || !Array.isArray(mediaIds)) {
      return res.status(400).json({
        success: false,
        message: "hardwareId/childDeviceId and mediaIds are required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    await prisma.childGalleryPhoto.updateMany({
      where: {
        childDeviceId: childDevice.id,
        mediaId: { in: mediaIds.map((id) => String(id)) },
      },
      data: {
        pendingDelete: false,
        deletedAt: new Date(),
      },
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent toggles child gallery delete protection
// @route   POST /api/device/:childDeviceId/gallery-protection
export const toggleGalleryDeleteProtection = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const { preventGalleryDelete } = req.body;
    const parentId = req.user?.id || req.parent?.id;

    if (typeof preventGalleryDelete !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "preventGalleryDelete boolean is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        ...(parentId ? { parentId } : {}),
      },
      select: { id: true, hardwareId: true },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    await prisma.childDevice.update({
      where: { id: childDevice.id },
      data: { preventGalleryDelete },
    });

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        preventGalleryDelete,
      };
      io.to(`child_${childDevice.hardwareId}`).emit("child:rules_updated", payload);
      io.to(`device_${childDevice.hardwareId}`).emit("child:rules_updated", payload);
      io.to(`child_${childDevice.id}`).emit("child:rules_updated", payload);
    } catch (socketError) {
      console.error("[SOCKET] Failed to emit gallery protection update:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      data: { preventGalleryDelete },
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
    const { isLocked, isInternetBlocked, screenAction, lockPin } = req.body;

    dbg("updateDeviceRemoteControls:start", {
      childDeviceId,
      parentId,
      isLocked,
      isInternetBlocked,
      screenAction,
    });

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
        lockPin: true,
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
    if (typeof lockPin === "string" && /^\d{4,6}$/.test(lockPin.trim())) {
      updateData.lockPin = lockPin.trim();
    }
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
        lockPin: true,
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
        lockPin: updated.lockPin || null,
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
      io.to(`parent:${updated.parentId}`).emit("parent:device_lock_updated", {
        deviceId: updated.id,
        isLocked: Boolean(updated.isLocked),
        lockPin: updated.lockPin || null,
      });
      io.to(`parent_${updated.parentId}`).emit("parent:device_lock_updated", {
        deviceId: updated.id,
        isLocked: Boolean(updated.isLocked),
        lockPin: updated.lockPin || null,
      });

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
        lockPin: updated.lockPin || null,
        isInternetBlocked: Boolean(updated.isInternetBlocked),
      },
    });
  } catch (error) {
    console.error("[updateDeviceRemoteControls ERROR]:", error);
    next(error);
  }
};

// @desc    Child verifies Parent lock PIN on lock overlay to unlock device
// @route   POST /api/device/verify-lock-pin
export const verifyChildLockPin = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, pin } = req.body;
    const cleanPin = String(pin || "").trim();
    if (!cleanPin) {
      return res.status(400).json({ success: false, message: "PIN is required." });
    }
    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({ success: false, message: "Device identifier is required." });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        lockPin: true,
        isLocked: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    if (!childDevice.lockPin || childDevice.lockPin !== cleanPin) {
      return res.status(401).json({ success: false, message: "Incorrect PIN." });
    }

    const updated = await prisma.childDevice.update({
      where: { id: childDevice.id },
      data: { isLocked: false },
      select: { id: true, hardwareId: true, parentId: true, isLocked: true, lockPin: true },
    });

    await invalidateDevicePolicyCache(updated.id, updated.hardwareId);

    try {
      const io = req.app.get("io") || getIO();
      io.to(`parent:${updated.parentId}`).emit("parent:device_lock_updated", {
        deviceId: updated.id,
        isLocked: false,
        unlockedByPin: true,
      });
      io.to(`parent_${updated.parentId}`).emit("parent:device_lock_updated", {
        deviceId: updated.id,
        isLocked: false,
        unlockedByPin: true,
      });
      await broadcastUpdatedDevicePolicies(
        io,
        updated.id,
        updated.parentId,
        updated.hardwareId,
        { type: "REMOTE_CONTROLS_UPDATED" },
      );
    } catch { }

    return res.status(200).json({
      success: true,
      unlocked: true,
    });
  } catch (error) {
    console.error("[verifyChildLockPin ERROR]:", error);
    next(error);
  }
};