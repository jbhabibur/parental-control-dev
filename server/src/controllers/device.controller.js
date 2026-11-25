import crypto from "crypto";
import { prisma } from "../config/database.js";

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
