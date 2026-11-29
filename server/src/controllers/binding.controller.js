import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

/**
 * Ephemeral In-Memory Pairing Store (Industry Standard: no temporary pairing codes persisted in DB).
 * Key: 9-digit numeric code
 * Value: { code, parentId, parentHardwareId, parentName, expiresAtMs }
 */
const ephemeralBindingStore = new Map();
const BINDING_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const purgeExpiredBindingCodes = () => {
  const now = Date.now();
  for (const [code, entry] of ephemeralBindingStore.entries()) {
    if (!entry || entry.expiresAtMs <= now) {
      ephemeralBindingStore.delete(code);
    }
  }
};

// Generate unique 9-digit numeric string not currently active in memory
const generateNineDigitCode = () => {
  for (let i = 0; i < 10; i++) {
    const candidate = crypto.randomInt(100000000, 999999999).toString();
    if (!ephemeralBindingStore.has(candidate)) {
      return candidate;
    }
  }
  return crypto.randomInt(100000000, 999999999).toString();
};

// 1. Parent generates a 9-digit ephemeral binding code (stored in memory only, NOT in DB)
export const generateBindingCode = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    const parentHardwareId = req.body?.parentHardwareId
      ? String(req.body.parentHardwareId).trim()
      : null;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    purgeExpiredBindingCodes();

    // Invalidate any previous unused ephemeral codes for this parent
    for (const [existingCode, entry] of ephemeralBindingStore.entries()) {
      if (entry.parentId === parentId) {
        ephemeralBindingStore.delete(existingCode);
      }
    }

    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: { id: true, name: true, email: true },
    });

    if (!parent) {
      return res.status(404).json({
        success: false,
        message: "Authenticated parent account not found.",
      });
    }

    const code = generateNineDigitCode();
    const expiresAtMs = Date.now() + BINDING_CODE_TTL_MS;
    const expiresAt = new Date(expiresAtMs);

    ephemeralBindingStore.set(code, {
      code,
      parentId: parent.id,
      parentHardwareId,
      parentName: parent.name || "Parent",
      parentEmail: parent.email,
      expiresAtMs,
    });

    console.log(
      `[BINDING] Generated ephemeral code for parentId=${parent.id} parentHw=${parentHardwareId || "N/A"} (store size=${ephemeralBindingStore.size})`,
    );

    return res.status(201).json({
      success: true,
      code,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error("[generateBindingCode ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to generate binding code.",
    });
  }
};

// 2. Child binds device using the 9-digit ephemeral code + Dual-ID verification
// 2a. Step 1: Verify 9-digit binding code BEFORE final DB binding (child then grants permissions)
export const verifyBindingCode = async (req, res) => {
  try {
    const { code, hardwareId } = req.body;
    const cleanCode = String(code || "").replace(/\s+/g, "");
    const cleanChildHwId = String(hardwareId || "").trim();

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (!bindingEntry || bindingEntry.expiresAtMs <= Date.now() || bindingEntry.status === "COMPLETED") {
      bindingEntry.status = "COMPLETED";
    bindingEntry.expiresAtMs = Date.now() + 2 * 60 * 1000;
      return res.status(400).json({
        success: false,
        message: "Invalid or expired binding code. Please generate a new code.",
      });
    }

    if (
      bindingEntry.parentHardwareId &&
      bindingEntry.parentHardwareId === cleanChildHwId
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Cannot bind the same physical device as both Parent and Child.",
      });
    }

    const existingRegistry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId: cleanChildHwId },
    });

    if (existingRegistry && existingRegistry.role === "PARENT") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
      });
    }

    // Extend TTL by 10 minutes while child grants all permissions
    bindingEntry.expiresAtMs = Math.max(
      bindingEntry.expiresAtMs,
      Date.now() + 10 * 60 * 1000,
    );
    bindingEntry.verifiedHardwareId = cleanChildHwId;
    bindingEntry.status = "IN_PROGRESS";

    try {
      const io = req.app.get("io") || getIO();
      const progressPayload = {
        code: cleanCode,
        hardwareId: cleanChildHwId,
      };
      io.to(`parent:${bindingEntry.parentId}`).emit(
        "parent:binding_in_progress",
        progressPayload,
      );
      io.to(`parent_${bindingEntry.parentId}`).emit(
        "parent:binding_in_progress",
        progressPayload,
      );
    } catch {}

    return res.status(200).json({
      success: true,
      message: "Binding code verified. Please grant all required permissions.",
      code: cleanCode,
      parent: {
        id: bindingEntry.parentId,
        name: bindingEntry.parentName,
        email: bindingEntry.parentEmail,
      },
    });
  } catch (error) {
    console.error("[verifyBindingCode ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to verify binding code.",
    });
  }
};

// 2b. Step 2: Complete final binding AFTER all permissions are granted
export const completeBinding = async (req, res) => {
  try {
    const {
      code,
      hardwareId,
      deviceName,
      deviceModel,
      osVersion,
      isDeviceOwner,
      permissionsGranted,
    } = req.body;
    const cleanCode = String(code || "").replace(/\s+/g, "");
    const cleanChildHwId = String(hardwareId || "").trim();

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (!bindingEntry || bindingEntry.expiresAtMs <= Date.now() || bindingEntry.status === "COMPLETED") {
      bindingEntry.status = "COMPLETED";
    bindingEntry.expiresAtMs = Date.now() + 2 * 60 * 1000;
      return res.status(400).json({
        success: false,
        message: "Invalid or expired binding code. Please generate a new code.",
      });
    }

    if (
      bindingEntry.parentHardwareId &&
      bindingEntry.parentHardwareId === cleanChildHwId
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Cannot bind the same physical device as both Parent and Child.",
      });
    }

    const existingRegistry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId: cleanChildHwId },
    });

    if (existingRegistry && existingRegistry.role === "PARENT") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
      });
    }

    bindingEntry.status = "COMPLETED";
    bindingEntry.expiresAtMs = Date.now() + 2 * 60 * 1000;

    const sessionToken = crypto.randomBytes(32).toString("hex");
    const resolvedDeviceName =
      deviceName || deviceModel || "Child Android Device";

    const [, child] = await prisma.$transaction([
      prisma.deviceRegistry.upsert({
        where: { hardwareId: cleanChildHwId },
        update: {
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
        create: {
          hardwareId: cleanChildHwId,
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
      }),
      prisma.childDevice.upsert({
        where: { hardwareId: cleanChildHwId },
        update: {
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          isDeviceOwner: Boolean(isDeviceOwner),
          permissionsGranted: Boolean(permissionsGranted ?? true),
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: new Date(),
        },
        create: {
          hardwareId: cleanChildHwId,
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          isDeviceOwner: Boolean(isDeviceOwner),
          permissionsGranted: Boolean(permissionsGranted ?? true),
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: new Date(),
        },
      }),
    ]);

    console.log(
      `[FINAL BINDING SUCCESS] parent=${bindingEntry.parentEmail} <-> childDeviceId=${child.id} (hw=${cleanChildHwId})`,
    );
    bindingEntry.boundDevice = {
      id: child.id,
      deviceName: child.deviceName,
      deviceModel: child.deviceModel,
    };

    try {
      const io = req.app.get("io") || getIO();
      const boundPayload = {
        deviceId: child.id,
        hardwareId: child.hardwareId,
        device: child,
        parentEmail: bindingEntry.parentEmail,
      };
      io.to(`parent:${child.parentId}`).emit(
        "parent:device_bound",
        boundPayload,
      );
      io.to(`parent_${child.parentId}`).emit(
        "parent:device_bound",
        boundPayload,
      );
    } catch (socketError) {
      console.warn(
        "[SOCKET WARN] Failed to emit parent:device_bound:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Device bound to parent successfully.",
      sessionToken,
      child,
      parent: {
        id: bindingEntry.parentId,
        name: bindingEntry.parentName,
        email: bindingEntry.parentEmail,
      },
    });
  } catch (error) {
    console.error("[completeBinding ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to complete child device binding.",
    });
  }
};

// 1b. Parent polls binding code status as reliable fallback alongside Socket.IO
export const getBindingStatus = async (req, res) => {
  try {
    const cleanCode = String(req.params.code || "").replace(/\s+/g, "");
    const entry = ephemeralBindingStore.get(cleanCode);
    if (!entry) {
      return res.status(200).json({ success: true, status: "PENDING", device: null });
    }
    return res.status(200).json({
      success: true,
      status: entry.status || "PENDING",
      device: entry.boundDevice || null,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to check binding status." });
  }
};

// 2. Legacy single-step bind (kept for backward compatibility)
export const bindChildDevice = async (req, res) => {
  try {
    const { code, hardwareId, deviceName, deviceModel, osVersion } = req.body;
    const cleanCode = String(code || "").replace(/\s+/g, "");
    const cleanChildHwId = String(hardwareId || "").trim();

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    // 1. Validate ephemeral binding code from memory
    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (!bindingEntry || bindingEntry.expiresAtMs <= Date.now() || bindingEntry.status === "COMPLETED") {
      bindingEntry.status = "COMPLETED";
    bindingEntry.expiresAtMs = Date.now() + 2 * 60 * 1000;
      return res.status(400).json({
        success: false,
        message: "Invalid or expired binding code. Please generate a new code.",
      });
    }

    // 2. Dual-ID Check: Parent physical device cannot bind to itself as a Child
    if (
      bindingEntry.parentHardwareId &&
      bindingEntry.parentHardwareId === cleanChildHwId
    ) {
      return res.status(403).json({
        success: false,
        message:
          "Cannot bind the same physical device as both Parent and Child.",
      });
    }

    // 3. Enforce 1-Device-1-Role via central DeviceRegistry
    const existingRegistry = await prisma.deviceRegistry.findUnique({
      where: { hardwareId: cleanChildHwId },
    });

    if (existingRegistry && existingRegistry.role === "PARENT") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
      });
    }

    // 4. Consume and immediately delete the ephemeral code (single-use)
    bindingEntry.status = "COMPLETED";
    bindingEntry.expiresAtMs = Date.now() + 2 * 60 * 1000;

    const sessionToken = crypto.randomBytes(32).toString("hex");
    const resolvedDeviceName =
      deviceName || deviceModel || "Child Android Device";

    // 5. Persist only the verified Parent <-> Child device relationship
    const [, child] = await prisma.$transaction([
      prisma.deviceRegistry.upsert({
        where: { hardwareId: cleanChildHwId },
        update: {
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
        create: {
          hardwareId: cleanChildHwId,
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
      }),
      prisma.childDevice.upsert({
        where: { hardwareId: cleanChildHwId },
        update: {
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          lastSyncedAt: new Date(),
        },
        create: {
          hardwareId: cleanChildHwId,
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: new Date(),
        },
      }),
    ]);

    console.log(
      `[BINDING SUCCESS] parentId=${bindingEntry.parentId} <-> childDeviceId=${child.id} (hw=${cleanChildHwId})`,
    );

    try {
      const io = req.app.get("io") || getIO();
      const boundPayload = {
        deviceId: child.id,
        hardwareId: child.hardwareId,
        device: child,
      };
      io.to(`parent:${child.parentId}`).emit(
        "parent:device_bound",
        boundPayload,
      );
      io.to(`parent_${child.parentId}`).emit(
        "parent:device_bound",
        boundPayload,
      );
    } catch (socketError) {
      console.warn(
        "[SOCKET WARN] Failed to emit parent:device_bound:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Device bound to parent successfully.",
      sessionToken,
      child,
      parent: {
        id: bindingEntry.parentId,
        name: bindingEntry.parentName,
      },
    });
  } catch (error) {
    console.error("[bindChildDevice ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to bind child device.",
    });
  }
};
