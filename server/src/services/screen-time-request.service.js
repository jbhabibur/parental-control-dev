import { prisma } from "../config/database.js";

const createError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const APP_REQUEST_TYPES = ["APP_LIMIT_INCREASE", "APP_LIMIT_UPDATE"];

const TOTAL_REQUEST_TYPES = ["TOTAL_LIMIT_INCREASE", "TOTAL_LIMIT_UPDATE"];

// ==========================================
// CHILD: CREATE REQUEST
// ==========================================

export const createScreenTimeRequest = async (childId, data) => {
  const {
    deviceId,
    requestType,
    appIdentifier,
    requestedLimitMinutes,
    reason,
  } = data;

  const device = await prisma.device.findFirst({
    where: {
      id: deviceId,
      childId,
      child: {
        role: "CHILD",
        status: "ACTIVE",
      },
    },
    include: {
      screenTimePolicy: {
        include: {
          perAppLimits: true,
        },
      },
    },
  });

  if (!device) {
    throw createError("Device not found", 404);
  }

  const policy = device.screenTimePolicy;

  if (!policy || !policy.enabled) {
    throw createError("Screen time policy is not enabled", 400);
  }

  let currentLimitMinutes;

  if (TOTAL_REQUEST_TYPES.includes(requestType)) {
    currentLimitMinutes = policy.dailyLimitMinutes;
  } else if (APP_REQUEST_TYPES.includes(requestType)) {
    const appLimit = policy.perAppLimits.find(
      (item) => item.appIdentifier === appIdentifier,
    );

    if (!appLimit) {
      throw createError("App limit not found", 404);
    }

    currentLimitMinutes = appLimit.limitMinutes;
  }

  if (
    requestType.endsWith("INCREASE") &&
    requestedLimitMinutes <= currentLimitMinutes
  ) {
    throw createError(
      "Increase request must be greater than current limit",
      400,
    );
  }

  if (
    requestType.endsWith("UPDATE") &&
    requestedLimitMinutes === currentLimitMinutes
  ) {
    throw createError(
      "Requested limit must be different from current limit",
      400,
    );
  }

  // Avoid multiple pending requests for the same scope.
  const existingRequest = await prisma.screenTimeRequest.findFirst({
    where: {
      childId,
      deviceId,
      status: "PENDING",
      appIdentifier: appIdentifier ?? null,
    },
  });

  if (existingRequest) {
    throw createError("A pending request already exists for this limit", 409);
  }

  return prisma.screenTimeRequest.create({
    data: {
      childId,
      deviceId,
      requestType,
      appIdentifier: appIdentifier ?? null,
      currentLimitMinutes,
      requestedLimitMinutes,
      reason: reason ?? null,
    },
  });
};

// ==========================================
// CHILD: MY REQUESTS
// ==========================================

export const getMyScreenTimeRequests = async (childId) => {
  return prisma.screenTimeRequest.findMany({
    where: { childId },
    include: {
      device: {
        select: {
          id: true,
          deviceName: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

// ==========================================
// PARENT: PENDING REQUESTS
// ==========================================

export const getPendingScreenTimeRequests = async (parentId) => {
  return prisma.screenTimeRequest.findMany({
    where: {
      status: "PENDING",
      child: {
        parentId,
        role: "CHILD",
      },
    },
    include: {
      child: {
        select: {
          id: true,
          name: true,
        },
      },
      device: {
        select: {
          id: true,
          deviceName: true,
        },
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  });
};

// ==========================================
// PARENT: CHILD REQUEST HISTORY
// ==========================================

export const getChildScreenTimeRequests = async (parentId, childId) => {
  const child = await prisma.user.findFirst({
    where: {
      id: childId,
      parentId,
      role: "CHILD",
    },
  });

  if (!child) {
    throw createError("Child not found", 404);
  }

  return prisma.screenTimeRequest.findMany({
    where: { childId },
    include: {
      device: {
        select: {
          id: true,
          deviceName: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

// ==========================================
// PARENT: APPROVE REQUEST
// ==========================================

export const approveScreenTimeRequest = async (parentId, requestId) => {
  return prisma.$transaction(async (tx) => {
    const request = await tx.screenTimeRequest.findFirst({
      where: {
        id: requestId,
        status: "PENDING",
        child: {
          parentId,
          role: "CHILD",
        },
        device: {
          child: {
            parentId,
          },
        },
      },
    });

    if (!request) {
      throw createError("Pending request not found or access denied", 404);
    }

    const policy = await tx.screenTimePolicy.findUnique({
      where: {
        deviceId: request.deviceId,
      },
    });

    if (!policy) {
      throw createError("Screen time policy not found", 404);
    }

    if (request.appIdentifier) {
      await tx.perAppLimit.upsert({
        where: {
          screenTimePolicyId_appIdentifier: {
            screenTimePolicyId: policy.id,
            appIdentifier: request.appIdentifier,
          },
        },
        create: {
          screenTimePolicyId: policy.id,
          appIdentifier: request.appIdentifier,
          limitMinutes: request.requestedLimitMinutes,
        },
        update: {
          limitMinutes: request.requestedLimitMinutes,
        },
      });
    } else {
      await tx.screenTimePolicy.update({
        where: {
          id: policy.id,
        },
        data: {
          dailyLimitMinutes: request.requestedLimitMinutes,
          updatedById: parentId,
        },
      });
    }

    return tx.screenTimeRequest.update({
      where: {
        id: request.id,
      },
      data: {
        status: "APPROVED",
        reviewedById: parentId,
        reviewedAt: new Date(),
      },
    });
  });
};

// ==========================================
// PARENT: REJECT REQUEST
// ==========================================

export const rejectScreenTimeRequest = async (parentId, requestId) => {
  const result = await prisma.screenTimeRequest.updateMany({
    where: {
      id: requestId,
      status: "PENDING",
      child: {
        parentId,
        role: "CHILD",
      },
    },
    data: {
      status: "REJECTED",
      reviewedById: parentId,
      reviewedAt: new Date(),
    },
  });

  if (result.count === 0) {
    throw createError("Pending request not found or access denied", 404);
  }

  return prisma.screenTimeRequest.findUnique({
    where: { id: requestId },
  });
};
