import crypto from "node:crypto";

import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import { generateDeviceTokens } from "./auth.service.js";

const generatePairingCode = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

const hashPairingCode = (code) => {
  return crypto.createHash("sha256").update(code).digest("hex");
};

// 1. Generate 6-digit pairing code & QR payload (Parent only)
export const generateDevicePairingCode = async (parentId) => {
  const parent = await prisma.user.findFirst({
    where: {
      id: parentId,
      role: "PARENT",
      status: "ACTIVE",
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
    },
  });

  if (!parent) {
    const error = new Error("Active parent account not found");
    error.statusCode = 404;
    throw error;
  }

  // Cancel any older unused pending codes by this parent
  await prisma.devicePairing.updateMany({
    where: {
      parentId,
      status: "PENDING",
    },
    data: {
      status: "CANCELLED",
    },
  });

  const pairingCode = generatePairingCode();
  const pairingCodeHash = hashPairingCode(pairingCode);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // Valid for 5 minutes

  await prisma.devicePairing.create({
    data: {
      parentId,
      childId: null,
      pairingCodeHash,
      expiresAt,
    },
  });

  const parentContact = parent.email || parent.phone;

  const qrPayload = JSON.stringify({
    type: "PARENTAL_PAIRING",
    pairingCode,
    parentName: parent.name || parentContact,
    parentContact,
  });

  return {
    pairingCode,
    qrPayload,
    expiresAt,
  };
};

// Recreate 6-digit pairing code & QR payload
export const recreateDevicePairingCode = async (parentId) => {
  return generateDevicePairingCode(parentId);
};

// Verify pairing code & return Parent info before final confirmation (Read-only)
export const verifyDevicePairingCode = async (pairingCode) => {
  if (!pairingCode || String(pairingCode).length !== 6) {
    const error = new Error("Please enter a valid 6-digit pairing code");
    error.statusCode = 400;
    throw error;
  }

  const pairingCodeHash = hashPairingCode(String(pairingCode));
  const now = new Date();

  const pairing = await prisma.devicePairing.findFirst({
    where: {
      pairingCodeHash,
      status: "PENDING",
    },
    select: {
      id: true,
      expiresAt: true,
      parent: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
        },
      },
    },
  });

  if (!pairing) {
    const error = new Error("Invalid or already used pairing code");
    error.statusCode = 400;
    throw error;
  }

  if (pairing.expiresAt <= now) {
    await prisma.devicePairing.update({
      where: { id: pairing.id },
      data: { status: "EXPIRED" },
    });

    const error = new Error("Pairing code has expired");
    error.statusCode = 400;
    throw error;
  }

  return {
    valid: true,
    parent: pairing.parent,
    expiresAt: pairing.expiresAt,
  };
};

// Get all bound child devices for Parent Home Screen
export const getBoundDevicesForParent = async (parentId) => {
  const children = await prisma.user.findMany({
    where: {
      parentId,
      role: "CHILD",
      status: "ACTIVE",
    },
    select: {
      id: true,
      name: true,
      avatar: true,
      birthYear: true,
      birthMonth: true,
      device: {
        select: {
          id: true,
          deviceName: true,
          platform: true,
          status: true,
          lastSeenAt: true,
          consentAccepted: true,
          consentTimestamp: true,
          createdAt: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  return children.filter((child) => child.device !== null);
};

// 2. Complete device pairing (1 Device = 1 Child auto-created & bound)
export const completeDevicePairing = async (deviceData, req) => {
  const {
    pairingCode,
    deviceIdentifier,
    deviceName,
    platform,
    osVersion,
    appVersion,
    consentAccepted,
    consentTimestamp,
    childProfile,
  } = deviceData;

  if (!consentAccepted) {
    const error = new Error("Guardian consent is required before pairing");
    error.statusCode = 400;
    throw error;
  }

  const pairingCodeHash = hashPairingCode(pairingCode);
  const now = new Date();

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Find pending pairing
      const pairing = await tx.devicePairing.findFirst({
        where: {
          pairingCodeHash,
          status: "PENDING",
        },
        select: {
          id: true,
          parentId: true,
          expiresAt: true,
          parent: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
            },
          },
        },
      });

      if (!pairing) {
        return {
          error: "Invalid or already used pairing code",
          statusCode: 400,
        };
      }

      // Check expiration
      if (pairing.expiresAt <= now) {
        await tx.devicePairing.update({
          where: { id: pairing.id },
          data: { status: "EXPIRED" },
        });

        return {
          error: "Pairing code has expired",
          statusCode: 400,
        };
      }

      // Enforce 1 Device = 1 Child (reject if physical device is already bound)
      const existingDevice = await tx.device.findUnique({
        where: { deviceIdentifier },
        select: { id: true },
      });

      if (existingDevice) {
        return {
          error: "This device is already bound to a child account",
          statusCode: 409,
        };
      }

      // Create 1 new CHILD user specifically for this device under the Parent
      const childUser = await tx.user.create({
        data: {
          name: childProfile?.name || deviceName || "Child",
          avatar: childProfile?.avatar || null,
          birthYear: childProfile?.birthYear || null,
          birthMonth: childProfile?.birthMonth || null,
          role: "CHILD",
          status: "ACTIVE",
          parentId: pairing.parentId,
        },
        select: {
          id: true,
          name: true,
          avatar: true,
          birthYear: true,
          birthMonth: true,
        },
      });

      // Create device linked 1-to-1 with childUser
      const device = await tx.device.create({
        data: {
          childId: childUser.id,
          deviceIdentifier,
          deviceName: childProfile?.name || deviceName,
          platform,
          osVersion,
          appVersion,
          consentAccepted: Boolean(consentAccepted),
          consentTimestamp: consentTimestamp ? new Date(consentTimestamp) : now,
          lastSeenAt: now,
        },
        select: {
          id: true,
          childId: true,
          deviceIdentifier: true,
          deviceName: true,
          platform: true,
          osVersion: true,
          status: true,
          consentAccepted: true,
          consentTimestamp: true,
          createdAt: true,
        },
      });

      // Complete pairing atomically
      const updated = await tx.devicePairing.updateMany({
        where: {
          id: pairing.id,
          status: "PENDING",
          expiresAt: { gt: now },
        },
        data: {
          childId: childUser.id,
          deviceId: device.id,
          status: "COMPLETED",
          completedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new Error("Pairing code has already been used or expired");
      }

      // Generate child device JWT tokens
      const tokens = await generateDeviceTokens(device, req, tx);

      return {
        parent: pairing.parent,
        child: childUser,
        device,
        ...tokens,
      };
    });

    if (result.error) {
      const error = new Error(result.error);
      error.statusCode = result.statusCode;
      throw error;
    }

    const parentContact = result.parent.email || result.parent.phone;
    const parentDisplayName = result.parent.name
      ? `${result.parent.name} (${parentContact})`
      : parentContact;

    // Emit real-time pairing event to Parent room & Child device room
    try {
      const io = getIO();

      // 1. Parent sees new Child & Device added in real-time
      io.to(`parent:${result.parent.id}`).emit("device:paired", {
        success: true,
        message: `Bound with ${result.device.deviceName}`,
        child: result.child,
        device: result.device,
        guardianEmail: result.parent.email,
        guardianPhone: result.parent.phone,
        consentAccepted: result.device.consentAccepted,
        consentTimestamp: result.device.consentTimestamp,
        pairedAt: now.toISOString(),
      });

      // 2. Child sees bound Parent info in real-time
      io.to(`device:${result.device.id}`).emit("parent:bound", {
        bound: true,
        message: `Bound with parent ${parentDisplayName}`,
        parent: result.parent,
        child: result.child,
        device: result.device,
      });
    } catch (socketError) {
      console.error(
        "[SOCKET DEBUG] Failed to emit pairing events:",
        socketError.message,
      );
    }

    return {
      bindingMessage: `Bound with parent ${parentDisplayName}`,
      parent: result.parent,
      guardianEmail: result.parent.email,
      guardianPhone: result.parent.phone,
      child: result.child,
      device: result.device,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  } catch (error) {
    if (error.code === "P2002") {
      const duplicateError = new Error("This device is already bound");
      duplicateError.statusCode = 409;
      throw duplicateError;
    }

    throw error;
  }
};

// 3. Get Child Binding Status (For Child App Home Screen / Restart)
export const getChildBindingStatus = async (deviceId) => {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    select: {
      id: true,
      deviceName: true,
      platform: true,
      status: true,
      consentAccepted: true,
      consentTimestamp: true,
      child: {
        select: {
          id: true,
          name: true,
          avatar: true,
          birthYear: true,
          birthMonth: true,
          parent: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
            },
          },
        },
      },
    },
  });

  if (!device || !device.child?.parent) {
    const error = new Error("Device is not bound to any parent");
    error.statusCode = 404;
    throw error;
  }

  const parentContact = device.child.parent.email || device.child.parent.phone;
  const parentDisplayName = device.child.parent.name
    ? `${device.child.parent.name} (${parentContact})`
    : parentContact;

  return {
    bound: true,
    bindingMessage: `Bound with parent ${parentDisplayName}`,
    parent: device.child.parent,
    child: {
      id: device.child.id,
      name: device.child.name,
      avatar: device.child.avatar,
      birthYear: device.child.birthYear,
      birthMonth: device.child.birthMonth,
    },
    device: {
      id: device.id,
      deviceName: device.deviceName,
      platform: device.platform,
      status: device.status,
    },
  };
};
