import { prisma } from "../config/database.js";

// ========== Record App Usage ==========
export const recordAppUsage = async (deviceId, data) => {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    select: {
      id: true,
      childId: true,
    },
  });

  if (!device) {
    const error = new Error("Device not found");
    error.statusCode = 404;
    throw error;
  }

  const startedAt = new Date(data.startedAt);

  const existingUsage = await prisma.appUsage.findFirst({
    where: {
      deviceId: device.id,
      appIdentifier: data.appIdentifier,
      startedAt,
    },
  });

  if (existingUsage) {
    return prisma.appUsage.update({
      where: {
        id: existingUsage.id,
      },
      data: {
        endedAt: data.endedAt ?? null,
        durationSeconds: data.durationSeconds ?? 0,
      },
    });
  }

  return prisma.appUsage.create({
    data: {
      deviceId: device.id,
      childId: device.childId,
      appIdentifier: data.appIdentifier,
      startedAt,
      endedAt: data.endedAt ?? null,
      durationSeconds: data.durationSeconds ?? 0,
    },
  });
};

// ========= Get Device App Usage ==========
export const getDeviceAppUsage = async (parentId, deviceId) => {
  const device = await prisma.device.findFirst({
    where: {
      id: deviceId,
      child: {
        parentId,
        role: "CHILD",
      },
    },
    select: {
      id: true,
    },
  });

  if (!device) {
    const error = new Error("Device not found");
    error.statusCode = 404;
    throw error;
  }

  return prisma.appUsage.findMany({
    where: {
      deviceId,
    },
    orderBy: {
      startedAt: "desc",
    },
  });
};

// ========= Get App Usage Summary ==========
export const getAppUsageSummary = async (parentId, deviceId) => {
  const device = await prisma.device.findFirst({
    where: {
      id: deviceId,
      child: {
        parentId,
        role: "CHILD",
      },
    },
    select: {
      id: true,
    },
  });

  if (!device) {
    const error = new Error("Device not found");
    error.statusCode = 404;
    throw error;
  }

  return prisma.appUsage.groupBy({
    by: ["appIdentifier"],
    where: {
      deviceId,
    },
    _sum: {
      durationSeconds: true,
    },
    _count: {
      id: true,
    },
    orderBy: {
      _sum: {
        durationSeconds: "desc",
      },
    },
  });
};

export const getMyDeviceMonitoring = async (deviceId, startedAt) => {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    select: { id: true },
  });

  if (!device) {
    const error = new Error("Device not found");
    error.statusCode = 404;
    throw error;
  }

  const dayStart = new Date(startedAt);

  if (Number.isNaN(dayStart.getTime())) {
    const error = new Error("Invalid usage date");
    error.statusCode = 400;
    throw error;
  }

  const [appUsage, latestActivity] = await Promise.all([
    prisma.appUsage.findMany({
      where: {
        deviceId,
        startedAt: dayStart,
      },
      orderBy: {
        durationSeconds: "desc",
      },
    }),

    prisma.deviceActivity.findFirst({
      where: {
        deviceId,
        foregroundApp: { not: null },
        capturedAt: {
          gte: new Date(Date.now() - 2 * 60 * 1000),
        },
      },
      orderBy: {
        capturedAt: "desc",
      },
      select: {
        foregroundApp: true,
        capturedAt: true,
      },
    }),
  ]);

  const totalSeconds = appUsage.reduce(
    (total, item) => total + item.durationSeconds,
    0,
  );

  return {
    totalSeconds,
    totalMinutes: Math.floor(totalSeconds / 60),
    appUsage,
    currentApp: latestActivity?.foregroundApp ?? null,
    currentAppCapturedAt: latestActivity?.capturedAt ?? null,
  };
};
