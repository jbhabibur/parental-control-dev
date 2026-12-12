import { prisma } from "../config/database.js";

export async function requireValidChildSession(req, res, next) {
  const authorization = req.headers.authorization;
  const token =
    authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";

  if (!token || token.includes(".")) {
    return next();
  }

  try {
    const childDevice = await prisma.childDevice.findFirst({
      where: {
        isBound: true,
        parentId: { not: "" },
        OR: [{ sessionToken: token }, { safeBrowserToken: token }],
      },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        sessionToken: true,
        safeBrowserToken: true,
      },
    });

    if (!childDevice) {
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "This child session has ended. Please bind the device again.",
      });
    }

    const requestedHardwareId = String(
      req.params?.hardwareId ||
        req.body?.hardwareId ||
        req.query?.hardwareId ||
        req.headers["x-hardware-id"] ||
        "",
    ).trim();
    const requestedChildId = String(
      req.params?.childDeviceId ||
        req.body?.childDeviceId ||
        req.query?.childDeviceId ||
        "",
    ).trim();
    const requestedDeviceId = String(
      req.params?.deviceId ||
        req.body?.deviceId ||
        req.query?.deviceId ||
        "",
    ).trim();
    if (
      (requestedHardwareId && requestedHardwareId !== childDevice.hardwareId) ||
      (requestedChildId && requestedChildId !== childDevice.id) ||
      (requestedDeviceId &&
        requestedDeviceId !== childDevice.id &&
        requestedDeviceId !== childDevice.hardwareId)
    ) {
      return res.status(403).json({
        success: false,
        code: "CHILD_SESSION_SCOPE_MISMATCH",
        message: "This child session cannot access another device.",
      });
    }

    const registry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId: childDevice.hardwareId },
      select: { role: true },
    });
    if (registry?.role !== "CHILD") {
      return res.status(403).json({
        success: false,
        code: "INVALID_DEVICE_ROLE",
        message: "This device is no longer registered as a Child device.",
      });
    }

    req.childDevice = childDevice;
    req.childSessionType =
      childDevice.sessionToken === token ? "CHILD" : "SAFE_BROWSER";
    return next();
  } catch (error) {
    return next(error);
  }
}
