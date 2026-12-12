import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

export const SAFE_BROWSER_UNBOUND_MESSAGE = "install child and bind you parent";

const BINDING_CODE_TTL_MS = 10 * 60 * 1000;

const hashCode = (code) =>
  crypto.createHash("sha256").update(String(code)).digest("hex");

const makeError = (statusCode, message) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const generateNineDigitCode = async () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = crypto.randomInt(100000000, 1000000000).toString();
    const exists = await prisma.bindingCode.findUnique({
      where: { codeHash: hashCode(code) },
      select: { id: true },
    });
    if (!exists) return code;
  }
  throw new Error("Unable to generate a unique binding code.");
};

const publicChild = (child) => {
  const { safeBrowserToken: _safeBrowserToken, ...result } = child;
  return result;
};

const bindChildWithCode = async ({
  code,
  hardwareId,
  deviceName,
  deviceModel,
  osVersion,
  isDeviceOwner,
  permissionsGranted,
  requireVerification,
}) => {
  const cleanCode = String(code || "").replace(/\s+/g, "");
  const cleanHardwareId = String(hardwareId || "").trim();

  if (!/^\d{9}$/.test(cleanCode) || !cleanHardwareId) {
    throw makeError(
      400,
      "A valid 9-digit binding code and hardwareId are required.",
    );
  }

  const now = new Date();
  const sessionToken = crypto.randomBytes(32).toString("hex");
  const safeBrowserToken = crypto.randomBytes(32).toString("hex");
  const resolvedDeviceName = deviceName || deviceModel || "Child Android Device";

  return prisma.$transaction(async (tx) => {
    const binding = await tx.bindingCode.findUnique({
      where: { codeHash: hashCode(cleanCode) },
      include: {
        parent: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    if (
      !binding ||
      binding.consumedAt ||
      binding.expiresAt <= now
    ) {
      throw makeError(
        400,
        "Invalid or expired binding code. Please generate a new code.",
      );
    }

    if (
      (requireVerification && binding.verifiedHardwareId !== cleanHardwareId) ||
      (binding.verifiedHardwareId &&
        binding.verifiedHardwareId !== cleanHardwareId)
    ) {
      throw makeError(
        403,
        "This binding code was verified on a different device.",
      );
    }

    const consumed = await tx.bindingCode.updateMany({
      where: {
        id: binding.id,
        consumedAt: null,
        expiresAt: { gt: now },
        ...(binding.verifiedHardwareId
          ? { verifiedHardwareId: cleanHardwareId }
          : { verifiedHardwareId: null }),
      },
      data: {
        status: "COMPLETED",
        verifiedHardwareId: cleanHardwareId,
        consumedAt: now,
      },
    });

    if (consumed.count !== 1) {
      throw makeError(
        400,
        "Invalid or expired binding code. Please generate a new code.",
      );
    }

    await tx.$queryRaw`
      SELECT "id"
      FROM "DeviceRegistry"
      WHERE "hardwareId" = ${cleanHardwareId}
      FOR UPDATE
    `;

    const parentDevice = await tx.parentDevice.findFirst({
      where: {
        hardwareId: cleanHardwareId,
      },
      select: { id: true },
    });
    const registry = await tx.deviceRegistry.findUnique({
      where: { hardwareId: cleanHardwareId },
    });

    if (
      parentDevice ||
      registry?.role === "PARENT"
    ) {
      throw makeError(
        403,
        "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
      );
    }

    const existingChild = await tx.childDevice.findUnique({
      where: { hardwareId: cleanHardwareId },
      select: { id: true, parentId: true, isBound: true },
    });
    if (existingChild?.isBound) {
      throw makeError(
        409,
        existingChild.parentId === binding.parentId
          ? "This child device is already bound to this Parent."
          : "This device is already bound to another Parent.",
      );
    }

    if (!registry) {
      await tx.deviceRegistry.create({
        data: {
          hardwareId: cleanHardwareId,
          role: "CHILD",
          deviceModel: deviceModel || null,
        },
      });
    }

    const child = await tx.childDevice.upsert({
      where: { hardwareId: cleanHardwareId },
      update: {
        parentId: binding.parentId,
        deviceName: resolvedDeviceName,
        deviceModel: deviceModel || null,
        osVersion: osVersion || null,
        sessionToken,
        safeBrowserToken,
        isActive: true,
        isBound: true,
        boundAt: now,
        isDeviceOwner: Boolean(isDeviceOwner),
        permissionsGranted: Boolean(permissionsGranted),
        installMode: "BLOCK_ALL",
        uninstallMode: "BLOCK_ALL",
        allowAppInstall: false,
        allowUninstall: false,
        lastSyncedAt: now,
      },
      create: {
        hardwareId: cleanHardwareId,
        parentId: binding.parentId,
        deviceName: resolvedDeviceName,
        deviceModel: deviceModel || null,
        osVersion: osVersion || null,
        sessionToken,
        safeBrowserToken,
        isActive: true,
        isBound: true,
        boundAt: now,
        isDeviceOwner: Boolean(isDeviceOwner),
        permissionsGranted: Boolean(permissionsGranted),
        installMode: "BLOCK_ALL",
        uninstallMode: "BLOCK_ALL",
        allowAppInstall: false,
        allowUninstall: false,
        lastSyncedAt: now,
      },
    });

    await tx.safeBrowsingConfig.upsert({
      where: { childDeviceId: child.id },
      update: {},
      create: { childDeviceId: child.id },
    });

    await tx.bindingCode.update({
      where: { id: binding.id },
      data: { childDeviceId: child.id },
    });

    return {
      child,
      parent: binding.parent,
      sessionToken,
    };
  });
};

export const generateBindingCode = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: { id: true },
    });
    if (!parent) {
      return res.status(404).json({
        success: false,
        message: "Authenticated parent account not found.",
      });
    }

    const code = await generateNineDigitCode();
    const expiresAt = new Date(Date.now() + BINDING_CODE_TTL_MS);
    await prisma.$transaction([
      prisma.bindingCode.deleteMany({
        where: { parentId, consumedAt: null },
      }),
      prisma.bindingCode.create({
        data: {
          codeHash: hashCode(code),
          parentId,
          expiresAt,
        },
      }),
    ]);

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

export const verifyBindingCode = async (req, res) => {
  try {
    const cleanCode = String(req.body?.code || "").replace(/\s+/g, "");
    const hardwareId = String(req.body?.hardwareId || "").trim();
    if (!/^\d{9}$/.test(cleanCode) || !hardwareId) {
      return res.status(400).json({
        success: false,
        message: "A valid 9-digit binding code and hardwareId are required.",
      });
    }

    const binding = await prisma.bindingCode.findUnique({
      where: { codeHash: hashCode(cleanCode) },
      include: {
        parent: {
          select: { id: true, name: true, email: true },
        },
      },
    });
    const now = new Date();
    if (!binding || binding.consumedAt || binding.expiresAt <= now) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired binding code. Please generate a new code.",
      });
    }

    const [parentDevice, registry] = await Promise.all([
      prisma.parentDevice.findFirst({
        where: { hardwareId },
        select: { id: true },
      }),
      prisma.deviceRegistry.findUnique({
        where: { hardwareId },
        select: { role: true },
      }),
    ]);
    if (parentDevice || registry?.role === "PARENT") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Parent device. It cannot be bound as a Child.",
      });
    }
    if (binding.verifiedHardwareId && binding.verifiedHardwareId !== hardwareId) {
      return res.status(403).json({
        success: false,
        message: "This binding code was verified on a different device.",
      });
    }

    const updated = await prisma.bindingCode.updateMany({
      where: {
        id: binding.id,
        consumedAt: null,
        expiresAt: { gt: now },
        OR: [
          { verifiedHardwareId: null },
          { verifiedHardwareId: hardwareId },
        ],
      },
      data: {
        status: "IN_PROGRESS",
        verifiedHardwareId: hardwareId,
      },
    });
    if (updated.count !== 1) {
      return res.status(409).json({
        success: false,
        message: "This binding code is being used by another device.",
      });
    }

    try {
      const io = req.app.get("io") || getIO();
      const progressPayload = { hardwareId };
      io.to(`parent:${binding.parentId}`).emit(
        "parent:binding_in_progress",
        progressPayload,
      );
      io.to(`parent_${binding.parentId}`).emit(
        "parent:binding_in_progress",
        progressPayload,
      );
    } catch (socketError) {
      console.warn("[SOCKET] Failed to emit binding progress:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      message: "Binding code verified. Continue device setup.",
      code: cleanCode,
      parent: binding.parent,
    });
  } catch (error) {
    console.error("[verifyBindingCode ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to verify binding code.",
    });
  }
};

export const completeBinding = async (req, res) => {
  try {
    const result = await bindChildWithCode({
      ...req.body,
      requireVerification: true,
    });
    const child = publicChild(result.child);

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
        deviceId: child.id,
        hardwareId: child.hardwareId,
        device: child,
      };
      io.to(`parent:${child.parentId}`).emit("parent:device_bound", payload);
      io.to(`parent_${child.parentId}`).emit("parent:device_bound", payload);
    } catch (socketError) {
      console.warn("[SOCKET] Failed to emit device-bound event:", socketError.message);
    }

    return res.status(200).json({
      success: true,
      message: "Device bound to parent successfully.",
      sessionToken: result.sessionToken,
      child,
      parent: result.parent,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    console.error("[completeBinding ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to complete child device binding.",
    });
  }
};

export const getBindingStatus = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    const code = String(req.params.code || "").replace(/\s+/g, "");
    const binding = await prisma.bindingCode.findFirst({
      where: {
        parentId,
        codeHash: hashCode(code),
      },
      include: {
        childDevice: {
          select: { id: true, deviceName: true, deviceModel: true },
        },
      },
    });

    if (!binding || binding.expiresAt <= new Date() && !binding.consumedAt) {
      return res.status(200).json({
        success: true,
        status: "EXPIRED",
        device: null,
      });
    }

    return res.status(200).json({
      success: true,
      status: binding.status,
      device: binding.childDevice,
    });
  } catch (error) {
    console.error("[getBindingStatus ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to check binding status.",
    });
  }
};

export const bindChildDevice = async (req, res) => {
  try {
    const result = await bindChildWithCode({
      ...req.body,
      requireVerification: false,
    });
    return res.status(200).json({
      success: true,
      message: "Device bound to parent successfully.",
      sessionToken: result.sessionToken,
      child: publicChild(result.child),
      parent: result.parent,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    console.error("[bindChildDevice ERROR]:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to bind child device.",
    });
  }
};

export const unbindChildDevice = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;
    const childDeviceId = String(
      req.params.childDeviceId || req.body?.childDeviceId || "",
    ).trim();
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
      where: { id: childDeviceId, parentId },
      select: { id: true, hardwareId: true, parentId: true },
    });
    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Bound child device not found for this parent.",
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.childDevice.delete({ where: { id: childDevice.id } });
      await tx.deviceRegistry.deleteMany({
        where: {
          hardwareId: childDevice.hardwareId,
          role: "CHILD",
        },
      });
      await tx.bindingCode.deleteMany({
        where: {
          parentId,
          verifiedHardwareId: childDevice.hardwareId,
          consumedAt: null,
        },
      });
    });

    try {
      const io = req.app.get("io") || getIO();
      const payload = {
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
        `safebrowser:${childDevice.hardwareId}`,
      ];
      for (const room of rooms) {
        io.to(room).emit("child:unbound", payload);
        io.to(room).emit("device:unbound", payload);
        io.to(room).emit("safebrowser:force_logout", payload);
      }
      io.to(`parent:${parentId}`).emit("parent:device_unbound", payload);
      io.to(`parent_${parentId}`).emit("parent:device_unbound", payload);
      io.to(`parent:${parentId}`).emit("parent:child_unbound", payload);
      io.to(`parent_${parentId}`).emit("parent:child_unbound", payload);
    } catch (socketError) {
      console.warn("[SOCKET] Failed to emit unbind events:", socketError.message);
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
