import { prisma } from "../config/database.js";

export const SAFE_BROWSER_UNBOUND_MESSAGE = "install child and bind you parent";

export async function requireBoundChildForSafeBrowser(req, res, next) {
  try {
    const token = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7).trim()
      : "";
    if (!token) {
      return res.status(401).json({
        success: false,
        allowed: false,
        code: "SESSION_REVOKED",
        message: "A bound child session is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        isBound: true,
        parentId: { not: "" },
        safeBrowserToken: token,
      },
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        parentId: true,
        isActive: true,
        isBound: true,
      },
    });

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

    if (
      !childDevice ||
      !childDevice.isBound ||
      !childDevice.parentId ||
      (requestedHardwareId && requestedHardwareId !== childDevice.hardwareId) ||
      (requestedChildId && requestedChildId !== childDevice.id)
    ) {
      return res.status(403).json({
        success: false,
        allowed: false,
        code: "CHILD_NOT_BOUND",
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    const registry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId: childDevice.hardwareId },
      select: { role: true },
    });
    if (!registry || registry.role !== "CHILD") {
      return res.status(403).json({
        success: false,
        allowed: false,
        code: "INVALID_DEVICE_ROLE",
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    req.childDevice = childDevice;
    return next();
  } catch (error) {
    return next(error);
  }
}
