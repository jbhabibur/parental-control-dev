import { prisma } from "../config/database.js";

// Update device heartbeat
export const updateDeviceHeartbeat = async (deviceId, ipAddress) => {
  const result = await prisma.device.updateMany({
    where: {
      id: deviceId,
      status: {
        notIn: ["LOCKED", "PAUSED", "REMOVED"],
      },
    },
    data: {
      lastSeenAt: new Date(),
      lastIpAddress: ipAddress || null,
    },
  });

  if (result.count !== 1) {
    const device = await prisma.device.findUnique({
      where: { id: deviceId },
      select: { id: true },
    });

    const error = new Error(
      device
        ? "Device is not allowed to access the system"
        : "Device not found",
    );

    error.statusCode = device ? 403 : 404;
    throw error;
  }

  return prisma.device.findUnique({
    where: { id: deviceId },
    select: {
      id: true,
      deviceName: true,
      platform: true,
      status: true,
      lastSeenAt: true,
      lastIpAddress: true,
    },
  });
};
