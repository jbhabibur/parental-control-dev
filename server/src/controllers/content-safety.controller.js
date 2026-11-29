import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

const getParentId = (req) => req.parent?.id || req.user?.id || null;

// POST /api/content-safety/notifications/sync (Child -> DB + Parent Socket)
export const syncChildNotifications = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, notifications } = req.body;
    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({ success: false, message: "hardwareId or childDeviceId is required." });
    }
    if (!Array.isArray(notifications) || notifications.length === 0) {
      return res.status(200).json({ success: true, syncedCount: 0 });
    }

    const device = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true, parentId: true, hardwareId: true },
    });
    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const rows = notifications
      .filter((n) => n.packageName && n.postedAt)
      .map((n) => ({
        childDeviceId: device.id,
        packageName: String(n.packageName),
        appName: String(n.appName || n.packageName),
        title: n.title ? String(n.title).slice(0, 300) : null,
        text: n.text ? String(n.text).slice(0, 1000) : null,
        postedAt: new Date(Number(n.postedAt) || n.postedAt),
      }));

    if (rows.length > 0) {
      await prisma.childNotificationLog.createMany({
        data: rows,
        skipDuplicates: true,
      });

      try {
        const io = req.app.get("io") || getIO();
        const payload = { deviceId: device.id, count: rows.length };
        io.to(`parent:${device.parentId}`).emit("parent:notifications_synced", payload);
        io.to(`parent_${device.parentId}`).emit("parent:notifications_synced", payload);
      } catch {}
    }

    return res.status(200).json({ success: true, syncedCount: rows.length });
  } catch (error) {
    next(error);
  }
};

// GET /api/content-safety/:deviceId/notifications (Parent Auth)
export const getChildNotifications = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;
    const { packageName, q } = req.query;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true },
    });
    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const logs = await prisma.childNotificationLog.findMany({
      where: {
        childDeviceId: device.id,
        ...(packageName ? { packageName: String(packageName) } : {}),
        ...(q
          ? {
              OR: [
                { appName: { contains: String(q), mode: "insensitive" } },
                { title: { contains: String(q), mode: "insensitive" } },
                { text: { contains: String(q), mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { postedAt: "desc" },
      take: 150,
    });

    return res.status(200).json({ success: true, data: logs });
  } catch (error) {
    next(error);
  }
};

// POST /api/content-safety/calls-sms/sync (Child -> DB + Parent Socket)
export const syncChildCallsAndSms = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, calls = [], sms = [] } = req.body;
    if (!hardwareId && !childDeviceId) {
      return res.status(400).json({ success: false, message: "hardwareId or childDeviceId is required." });
    }

    const device = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: { id: true, parentId: true },
    });
    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const callRows = Array.isArray(calls)
      ? calls
          .filter((c) => c.phoneNumber && c.calledAt)
          .map((c) => ({
            childDeviceId: device.id,
            phoneNumber: String(c.phoneNumber),
            contactName: c.contactName ? String(c.contactName) : null,
            callType: String(c.callType || "INCOMING").toUpperCase(),
            durationSeconds: Math.max(0, Math.round(Number(c.durationSeconds) || 0)),
            calledAt: new Date(Number(c.calledAt) || c.calledAt),
          }))
      : [];

    const smsRows = Array.isArray(sms)
      ? sms
          .filter((s) => s.address && s.receivedAt)
          .map((s) => ({
            childDeviceId: device.id,
            address: String(s.address),
            contactName: s.contactName ? String(s.contactName) : null,
            body: String(s.body || "").slice(0, 1000),
            smsType: String(s.smsType || "INBOX").toUpperCase(),
            receivedAt: new Date(Number(s.receivedAt) || s.receivedAt),
          }))
      : [];

    if (callRows.length > 0) {
      await prisma.childCallLog.createMany({ data: callRows, skipDuplicates: true });
    }
    if (smsRows.length > 0) {
      await prisma.childSmsLog.createMany({ data: smsRows, skipDuplicates: true });
    }

    if (callRows.length > 0 || smsRows.length > 0) {
      try {
        const io = req.app.get("io") || getIO();
        const payload = { deviceId: device.id, callsCount: callRows.length, smsCount: smsRows.length };
        io.to(`parent:${device.parentId}`).emit("parent:calls_sms_synced", payload);
        io.to(`parent_${device.parentId}`).emit("parent:calls_sms_synced", payload);
      } catch {}
    }

    return res.status(200).json({
      success: true,
      callsSynced: callRows.length,
      smsSynced: smsRows.length,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/content-safety/:deviceId/calls-sms (Parent Auth)
export const getChildCallsAndSms = async (req, res, next) => {
  try {
    const parentId = getParentId(req);
    const { deviceId } = req.params;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true },
    });
    if (!device) {
      return res.status(404).json({ success: false, message: "Child device not found." });
    }

    const [calls, sms] = await Promise.all([
      prisma.childCallLog.findMany({
        where: { childDeviceId: device.id },
        orderBy: { calledAt: "desc" },
        take: 100,
      }),
      prisma.childSmsLog.findMany({
        where: { childDeviceId: device.id },
        orderBy: { receivedAt: "desc" },
        take: 100,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: { calls, sms },
    });
  } catch (error) {
    next(error);
  }
};
