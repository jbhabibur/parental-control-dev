import crypto from "crypto";
import { prisma } from "../config/database.js";

// Generate unique 9-digit numeric string
const generateNineDigitCode = () => {
  return crypto.randomInt(100000000, 999999999).toString();
};

// 1. Parent generates a 9-digit binding code
export const generateBindingCode = async (req, res) => {
  try {
    const parentId = req.parent.id; // From auth middleware

    // Mark any previous unused codes for this parent as used/expired
    await prisma.bindingCode.updateMany({
      where: { parentId, isUsed: false },
      data: { isUsed: true },
    });

    const code = generateNineDigitCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes validity

    const bindingRecord = await prisma.bindingCode.create({
      data: {
        code,
        parentId,
        expiresAt,
      },
    });

    return res.status(201).json({
      success: true,
      code: bindingRecord.code,
      expiresAt: bindingRecord.expiresAt,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to generate binding code.",
    });
  }
};

// 2. Child binds device using the 9-digit code
export const bindChildDevice = async (req, res) => {
  try {
    const { code, hardwareId, deviceName, deviceModel } = req.body;
    const cleanCode = String(code || "").replace(/\s+/g, "");

    if (cleanCode.length !== 9 || !hardwareId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    // Enforce 1-Device-1-Role via central DeviceRegistry
    const existingRegistry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (existingRegistry) {
      if (existingRegistry.role === "PARENT") {
        return res.status(403).json({
          success: false,
          message:
            "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
        });
      }
      return res.status(409).json({
        success: false,
        message: "This device is already registered as a Child device.",
      });
    }

    // Validate the 9-digit binding code
    const bindingRecord = await prisma.bindingCode.findUnique({
      where: { code: cleanCode },
    });

    if (
      !bindingRecord ||
      bindingRecord.isUsed ||
      bindingRecord.expiresAt < new Date()
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired binding code.",
      });
    }

    // Atomic transaction: Register device role + Create ChildDevice + Mark code used
    const [, newChild] = await prisma.$transaction([
      prisma.deviceRegistry.create({
        data: {
          hardwareId,
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
      }),
      prisma.childDevice.create({
        data: {
          hardwareId,
          deviceName: deviceName || deviceModel || "Child Android Device",
          deviceModel: deviceModel || null,
          parentId: bindingRecord.parentId,
        },
      }),
      prisma.bindingCode.update({
        where: { id: bindingRecord.id },
        data: { isUsed: true },
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Child device successfully bound to parent account.",
      child: newChild,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Device binding failed.",
    });
  }
};

// 3. Central Device Role Check Endpoint (Used by both Parent & Child apps on launch)
export const checkDeviceRole = async (req, res) => {
  try {
    const { hardwareId } = req.params;

    const registry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (!registry) {
      return res.status(200).json({
        success: true,
        isRegistered: false,
        role: null,
      });
    }

    if (registry.role === "CHILD") {
      const child = await prisma.childDevice.findUnique({
        where: { hardwareId },
      });
      return res.status(200).json({
        success: true,
        isRegistered: true,
        role: "CHILD",
        child,
      });
    }

    return res.status(200).json({
      success: true,
      isRegistered: true,
      role: "PARENT",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to check device role.",
    });
  }
};
