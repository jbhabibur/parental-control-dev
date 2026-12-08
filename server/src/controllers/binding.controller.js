import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

export const SAFE_BROWSER_UNBOUND_MESSAGE = "install child and bind you parent";

const dbg = (tag, data = null) => {
  if (data !== null) {
    console.log(`[DBG][BINDING][${tag}]`, data);
  } else {
    console.log(`[DBG][BINDING][${tag}]`);
  }
};

/**
- Ephemeral In-Memory Pairing Store (Industry Standard: no temporary pairing codes persisted in DB).
- Key: 9-digit numeric code
- Value: { code, parentId, parentHardwareId, parentName, expiresAtMs }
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

    dbg("generateBindingCode:start", { parentId, parentHardwareId });

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    purgeExpiredBindingCodes();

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

    dbg("generateBindingCode:created", {
      parentId: parent.id,
      parentHw: parentHardwareId || "N/A",
      storeSize: ephemeralBindingStore.size,
    });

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

    dbg("verifyBindingCode:start", { code: cleanCode, hardwareId: cleanChildHwId });

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (
      !bindingEntry ||
      bindingEntry.expiresAtMs <= Date.now() ||
      bindingEntry.status === "COMPLETED"
    ) {
      dbg("verifyBindingCode:invalid_or_expired", { cleanCode });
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
    } catch { }

    dbg("verifyBindingCode:ok", {
      code: cleanCode,
      parentId: bindingEntry.parentId,
      hardwareId: cleanChildHwId,
    });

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

    dbg("completeBinding:start", {
      code: cleanCode,
      hardwareId: cleanChildHwId,
      deviceName,
      deviceModel,
      permissionsGranted,
    });

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (
      !bindingEntry ||
      bindingEntry.expiresAtMs <= Date.now() ||
      bindingEntry.status === "COMPLETED"
    ) {
      dbg("completeBinding:invalid_or_expired", {
        cleanCode,
        status: bindingEntry?.status || null,
      });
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
    const now = new Date();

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
          isBound: true,
          boundAt: now,
          isDeviceOwner: Boolean(isDeviceOwner),
          permissionsGranted: Boolean(permissionsGranted ?? true),
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: now,
        },
        create: {
          hardwareId: cleanChildHwId,
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          isBound: true,
          boundAt: now,
          isDeviceOwner: Boolean(isDeviceOwner),
          permissionsGranted: Boolean(permissionsGranted ?? true),
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: now,
        },
      }),
    ]);

    await prisma.safeBrowsingConfig.upsert({
      where: { childDeviceId: child.id },
      update: {},
      create: { childDeviceId: child.id },
    });

    dbg("completeBinding:success", {
      parentId: bindingEntry.parentId,
      parentEmail: bindingEntry.parentEmail,
      childId: child.id,
      hardwareId: cleanChildHwId,
      isBound: child.isBound,
    });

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
    dbg("getBindingStatus", {
      code: cleanCode,
      found: Boolean(entry),
      status: entry?.status || "PENDING",
      boundDeviceId: entry?.boundDevice?.id || null,
    });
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

    dbg("bindChildDevice:start", { code: cleanCode, hardwareId: cleanChildHwId });

    if (cleanCode.length !== 9 || !cleanChildHwId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    purgeExpiredBindingCodes();

    const bindingEntry = ephemeralBindingStore.get(cleanCode);
    if (
      !bindingEntry ||
      bindingEntry.expiresAtMs <= Date.now() ||
      bindingEntry.status === "COMPLETED"
    ) {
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
    const now = new Date();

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
          isBound: true,
          boundAt: now,
          lastSyncedAt: now,
        },
        create: {
          hardwareId: cleanChildHwId,
          parentId: bindingEntry.parentId,
          deviceName: resolvedDeviceName,
          deviceModel: deviceModel || null,
          osVersion: osVersion || null,
          sessionToken,
          isActive: true,
          isBound: true,
          boundAt: now,
          installMode: "BLOCK_ALL",
          uninstallMode: "BLOCK_ALL",
          allowAppInstall: false,
          allowUninstall: false,
          lastSyncedAt: now,
        },
      }),
    ]);

    await prisma.safeBrowsingConfig.upsert({
      where: { childDeviceId: child.id },
      update: {},
      create: { childDeviceId: child.id },
    });

    dbg("bindChildDevice:success", {
      parentId: bindingEntry.parentId,
      childId: child.id,
      hardwareId: cleanChildHwId,
    });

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

// 3. Parent-only unbind: permanently deletes ChildDevice from DB, sends Child to Pairing Code screen, and logs out SafeBrowser
export const unbindChildDevice = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    const childDeviceId = String(
      req.params.childDeviceId || req.body?.childDeviceId || "",
    ).trim();

    dbg("unbindChildDevice:hit", {
      url: req.originalUrl,
      parentId,
      childDeviceId,
      params: req.params,
      body: req.body,
    });

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    if (!childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "childDeviceId is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        id: childDeviceId,
        parentId,
      },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
      },
    });

    if (!childDevice) {
      dbg("unbindChildDevice:not_found", { childDeviceId, parentId });
      return res.status(404).json({
        success: false,
        message: "Bound child device not found for this parent.",
      });
    }

    await prisma.$transaction(async (tx) => {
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

    dbg("unbindChildDevice:deleted", {
      parentId,
      childDeviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
    });

    try {
      const io = req.app.get("io") || getIO();
      if (io) {
        const unboundPayload = {
          id: childDevice.id,
          childDeviceId: childDevice.id,
          deviceId: childDevice.id,
          hardwareId: childDevice.hardwareId,
          parentId,
          reason: "UNBOUND_BY_PARENT",
          action: "UNBOUND",
          redirectTo: "PAIRING_CODE_SCREEN",
          safeBrowserAction: "FORCE_LOGOUT",
          safeBrowserMessage: SAFE_BROWSER_UNBOUND_MESSAGE,
        };

        const rooms = [
          `device:${childDevice.id}`,
          `child_${childDevice.hardwareId}`,
          `child:${childDevice.hardwareId}`,
          `hardware:${childDevice.hardwareId}`,
        ];

        for (const room of rooms) {
          io.to(room).emit("child:unbound", unboundPayload);
          io.to(room).emit("device:unbound", unboundPayload);
          io.to(room).emit("safebrowser:force_logout", unboundPayload);
        }

        io.to(`parent:${parentId}`).emit(
          "parent:device_unbound",
          { deviceId: childDevice.id, hardwareId: childDevice.hardwareId },
        );
        io.to(`parent_${parentId}`).emit(
          "parent:device_unbound",
          { deviceId: childDevice.id, hardwareId: childDevice.hardwareId },
        );
        io.to(`parent:${parentId}`).emit(
          "parent:child_unbound",
          unboundPayload,
        );
        io.to(`parent_${parentId}`).emit(
          "parent:child_unbound",
          unboundPayload,
        );
      }
    } catch (socketError) {
      console.warn(
        "[SOCKET WARN] Failed to emit unbind events:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Child device unbound and deleted from database.",
      deletedChildDeviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      childAppAction: "NAVIGATE_TO_PAIRING_CODE",
      safeBrowserAction: "FORCE_LOGOUT",
      safeBrowserMessage: SAFE_BROWSER_UNBOUND_MESSAGE,
    });
  } catch (error) {
    console.error("[unbindChildDevice ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to unbind child device.",
    });
  }
};