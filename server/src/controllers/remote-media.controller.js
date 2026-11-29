import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

const getParentId = (req) => req.parent?.id || req.user?.id || null;

// POST /api/remote-media/telemetry (Child -> DB + Parent Socket)
export const syncChildTelemetry = async (req, res, next) => {
  try {
    const { hardwareId, batteryLevel, isCharging, networkType } = req.body;
    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "hardwareId is required.",
      });
    }

    const updateData = {
      isActive: true,
      lastSyncedAt: new Date(),
    };
    if (batteryLevel !== undefined && batteryLevel !== null && Number.isFinite(Number(batteryLevel))) {
      updateData.batteryLevel = Math.max(0, Math.min(100, Math.round(Number(batteryLevel))));
    }
    if (typeof isCharging === "boolean") {
      updateData.isCharging = isCharging;
    }
    if (typeof networkType === "string" && networkType.trim()) {
      updateData.networkType = networkType.trim().toUpperCase();
    }

    const updated = await prisma.childDevice.update({
      where: { hardwareId },
      data: updateData,
      select: {
        id: true,
        parentId: true,
        hardwareId: true,
        batteryLevel: true,
        isCharging: true,
        networkType: true,
        lastSyncedAt: true,
      },
    });

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: updated.id,
        hardwareId: updated.hardwareId,
        batteryLevel: updated.batteryLevel,
        isCharging: updated.isCharging,
        networkType: updated.networkType,
        lastSyncedAt: updated.lastSyncedAt,
      };
      io.to(`parent:${updated.parentId}`).emit("parent:telemetry_updated", payload);
      io.to(`parent_${updated.parentId}`).emit("parent:telemetry_updated", payload);
    } catch {}

    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    if (error?.code === "P2025") {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }
    next(error);
  }
};

// POST /api/remote-media/:deviceId/start (Parent Auth)
export const startRemoteMediaSession = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;
    const { type = "REMOTE_CAMERA", cameraFacing = "BACK" } = req.body;

    const validTypes = ["REMOTE_CAMERA", "SCREEN_MIRRORING", "ONE_WAY_AUDIO"];
    if (!validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid type. Allowed: ${validTypes.join(", ")}`,
      });
    }

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, hardwareId: true, parentId: true, deviceName: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    // End any previous active/requested session of this type for this device
    await prisma.remoteMediaSession.updateMany({
      where: {
        childDeviceId: device.id,
        type,
        status: { in: ["REQUESTED", "ACTIVE"] },
      },
      data: {
        status: "ENDED",
        endedAt: new Date(),
      },
    });

    const facing = cameraFacing === "FRONT" ? "FRONT" : "BACK";
    const session = await prisma.remoteMediaSession.create({
      data: {
        childDeviceId: device.id,
        parentId: device.parentId,
        type,
        cameraFacing: facing,
        status: "REQUESTED",
      },
    });

    try {
      const io = req.app.get("io") || getIO();
      const cmdPayload = {
        sessionId: session.id,
        deviceId: device.id,
        hardwareId: device.hardwareId,
        type: session.type,
        cameraFacing: session.cameraFacing,
      };
      io.to(`child:${device.hardwareId}`).emit("child:remote_media_start", cmdPayload);
      io.to(`child_${device.hardwareId}`).emit("child:remote_media_start", cmdPayload);
    } catch {}

    return res.status(201).json({
      success: true,
      message: `${type} session requested.`,
      data: session,
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/remote-media/:deviceId/stop (Parent Auth)
export const stopRemoteMediaSession = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;
    const { sessionId, type } = req.body || {};

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, hardwareId: true, parentId: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    await prisma.remoteMediaSession.updateMany({
      where: {
        childDeviceId: device.id,
        ...(sessionId ? { id: sessionId } : {}),
        ...(type ? { type } : {}),
        status: { in: ["REQUESTED", "ACTIVE"] },
      },
      data: {
        status: "ENDED",
        endedAt: new Date(),
      },
    });

    try {
      const io = req.app.get("io") || getIO();
      const stopPayload = {
        sessionId: sessionId || null,
        deviceId: device.id,
        hardwareId: device.hardwareId,
        type: type || null,
      };
      io.to(`child:${device.hardwareId}`).emit("child:remote_media_stop", stopPayload);
      io.to(`child_${device.hardwareId}`).emit("child:remote_media_stop", stopPayload);
    } catch {}

    return res.status(200).json({
      success: true,
      message: "Remote media session stopped.",
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/remote-media/:deviceId/switch-camera (Parent Auth)
export const switchRemoteCamera = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;
    const { sessionId, cameraFacing } = req.body;
    const facing = cameraFacing === "FRONT" ? "FRONT" : "BACK";

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, hardwareId: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    if (sessionId) {
      await prisma.remoteMediaSession.updateMany({
        where: { id: sessionId, childDeviceId: device.id },
        data: { cameraFacing: facing },
      });
    }

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        sessionId: sessionId || null,
        deviceId: device.id,
        hardwareId: device.hardwareId,
        cameraFacing: facing,
      };
      io.to(`child:${device.hardwareId}`).emit("child:remote_camera_switch", payload);
      io.to(`child_${device.hardwareId}`).emit("child:remote_camera_switch", payload);
    } catch {}

    return res.status(200).json({
      success: true,
      cameraFacing: facing,
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/remote-media/:deviceId/frame (Child streams live JPEG frame -> DB snapshot + Parent Socket)
export const uploadRemoteMediaFrame = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { sessionId, hardwareId, type = "REMOTE_CAMERA", frameBase64, width, height } = req.body;

    if (!frameBase64) {
      return res.status(400).json({ success: false, message: "frameBase64 is required." });
    }

    const device = await prisma.childDevice.findFirst({
      where: {
        OR: [{ id: deviceId }, ...(hardwareId ? [{ hardwareId }] : [])],
      },
      select: { id: true, parentId: true, hardwareId: true },
    });

    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    let activeSessionId = sessionId || null;

    // Emit live frame to Parent IMMEDIATELY (zero DB blocking / zero buffering)
    try {
      const io = req.app.get("io") || getIO();
      const framePayload = {
        sessionId: activeSessionId,
        deviceId: device.id,
        hardwareId: device.hardwareId,
        type,
        frameBase64,
        width: Number(width) || null,
        height: Number(height) || null,
        timestamp: Date.now(),
      };
      io.to(`parent:${device.parentId}`).emit("parent:remote_media_frame", framePayload);
      io.to(`parent_${device.parentId}`).emit("parent:remote_media_frame", framePayload);
    } catch {}

    // Fire-and-forget DB snapshot update (does not block live frame delivery)
    if (activeSessionId) {
      prisma.remoteMediaSession
        .updateMany({
          where: { id: activeSessionId, childDeviceId: device.id },
          data: {
            status: "ACTIVE",
            framesCount: { increment: 1 },
            lastSnapshotBase64: frameBase64,
          },
        })
        .catch(() => null);
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// POST /api/remote-media/:deviceId/status (Child reports session status/error)
export const reportRemoteMediaStatus = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { sessionId, hardwareId, status, errorMessage } = req.body;

    const device = await prisma.childDevice.findFirst({
      where: {
        OR: [{ id: deviceId }, ...(hardwareId ? [{ hardwareId }] : [])],
      },
      select: { id: true, parentId: true, hardwareId: true },
    });

    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const validStatuses = ["REQUESTED", "ACTIVE", "ENDED", "FAILED"];
    const nextStatus = validStatuses.includes(status) ? status : "FAILED";

    if (sessionId) {
      await prisma.remoteMediaSession
        .updateMany({
          where: { id: sessionId, childDeviceId: device.id },
          data: {
            status: nextStatus,
            errorMessage: errorMessage || null,
            ...(nextStatus === "ENDED" || nextStatus === "FAILED"
              ? { endedAt: new Date() }
              : {}),
          },
        })
        .catch(() => null);
    }

    try {
      const io = req.app.get("io") || getIO();
      const statusPayload = {
        sessionId: sessionId || null,
        deviceId: device.id,
        status: nextStatus,
        errorMessage: errorMessage || null,
      };
      io.to(`parent:${device.parentId}`).emit("parent:remote_media_status", statusPayload);
      io.to(`parent_${device.parentId}`).emit("parent:remote_media_status", statusPayload);
    } catch {}

    return res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

// GET /api/remote-media/:deviceId/sessions (Parent Auth)
export const getRemoteMediaSessions = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;
    const { type } = req.query;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const sessions = await prisma.remoteMediaSession.findMany({
      where: {
        childDeviceId: device.id,
        ...(type ? { type: String(type) } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        type: true,
        cameraFacing: true,
        status: true,
        framesCount: true,
        lastSnapshotBase64: true,
        errorMessage: true,
        startedAt: true,
        endedAt: true,
        createdAt: true,
      },
    });

    return res.status(200).json({ success: true, data: sessions });
  } catch (error) {
    next(error);
  }
};

// GET /api/remote-media/child-command/:hardwareId (Child polls pending/active remote media command)
export const getChildRemoteMediaCommand = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;
    const device = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: { id: true },
    });
    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const activeSession = await prisma.remoteMediaSession.findFirst({
      where: {
        childDeviceId: device.id,
        status: { in: ["REQUESTED", "ACTIVE"] },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        type: true,
        cameraFacing: true,
        status: true,
        startedAt: true,
      },
    });

    return res.status(200).json({
      success: true,
      data: activeSession || null,
    });
  } catch (error) {
    next(error);
  }
};
