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

    if (existingRegistry && existingRegistry.role === "PARENT") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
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

    // Generate cryptographically secure session token for the child device
    const sessionToken = crypto.randomBytes(32).toString("hex");
    const resolvedDeviceName =
      deviceName || deviceModel || "Child Android Device";

    // Atomic transaction: Register/update device role + Upsert ChildDevice + Mark code used
    const [, child] = await prisma.$transaction([
      prisma.deviceRegistry.upsert({
        where: { hardwareId },
        update: {
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
        create: {
          hardwareId,
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
      }),
      prisma.childDevice.upsert({
        where: { hardwareId },
        update: {
          parentId: bindingRecord.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          sessionToken,
          isActive: true,
        },
        create: {
          hardwareId,
          parentId: bindingRecord.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          sessionToken,
          isActive: true,
        },
      }),
      prisma.bindingCode.update({
        where: { id: bindingRecord.id },
        data: { isUsed: true },
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Device paired successfully",
      sessionToken,
      child,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Device binding failed.",
    });
  }
};
