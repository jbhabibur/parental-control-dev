import { prisma } from "../config/database.js";

// ==========================================
// HELPERS
// ==========================================

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message,
  });
};

const getDeviceAccess = async (deviceId, user) => {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    include: {
      child: true,
    },
  });

  if (!device) {
    return { error: "Device not found", status: 404 };
  }

  if (user.role === "CHILD" && device.childId !== user.id) {
    return { error: "Access denied", status: 403 };
  }

  if (user.role === "PARENT" && device.child?.parentId !== user.id) {
    return { error: "Access denied", status: 403 };
  }

  return { device };
};

const getPolicyByDevice = async (deviceId) => {
  return prisma.screenTimePolicy.findUnique({
    where: { deviceId },
  });
};

// ==========================================
// TOTAL SCREEN TIME POLICY
// ==========================================

// GET POLICY
export const getPolicy = async (req, res) => {
  try {
    const { deviceId } = req.params;

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const policy = await prisma.screenTimePolicy.findUnique({
      where: { deviceId },
      include: {
        perAppLimits: true,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Screen time policy fetched successfully",
      data: policy,
    });
  } catch (error) {
    console.error("getPolicy:", error);
    return sendError(res, 500, "Failed to fetch screen time policy");
  }
};

// CREATE POLICY
export const createPolicy = async (req, res) => {
  try {
    const { deviceId } = req.params;

    const { dailyLimitMinutes, enabled, bedtimeStart, bedtimeEnd, timezone } =
      req.body;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can create policy");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const existingPolicy = await getPolicyByDevice(deviceId);

    if (existingPolicy) {
      return sendError(res, 409, "Screen time policy already exists");
    }

    const policy = await prisma.screenTimePolicy.create({
      data: {
        childId: access.device.childId,
        deviceId,
        updatedById: req.user.id,
        dailyLimitMinutes,
        enabled: enabled ?? true,
        bedtimeStart: bedtimeStart ?? null,
        bedtimeEnd: bedtimeEnd ?? null,
        timezone: timezone ?? "Asia/Dhaka",
      },
      include: {
        perAppLimits: true,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Screen time policy created successfully",
      data: policy,
    });
  } catch (error) {
    console.error("createPolicy:", error);
    return sendError(res, 500, "Failed to create screen time policy");
  }
};

// UPDATE POLICY
export const updatePolicy = async (req, res) => {
  try {
    const { deviceId } = req.params;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can update policy");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const existingPolicy = await getPolicyByDevice(deviceId);

    if (!existingPolicy) {
      return sendError(res, 404, "Screen time policy not found");
    }

    const { dailyLimitMinutes, enabled, bedtimeStart, bedtimeEnd, timezone } =
      req.body;

    const policy = await prisma.screenTimePolicy.update({
      where: { deviceId },
      data: {
        ...(dailyLimitMinutes !== undefined && {
          dailyLimitMinutes,
        }),
        ...(enabled !== undefined && { enabled }),
        ...(bedtimeStart !== undefined && { bedtimeStart }),
        ...(bedtimeEnd !== undefined && { bedtimeEnd }),
        ...(timezone !== undefined && { timezone }),
        updatedById: req.user.id,
      },
      include: {
        perAppLimits: true,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Screen time policy updated successfully",
      data: policy,
    });
  } catch (error) {
    console.error("updatePolicy:", error);
    return sendError(res, 500, "Failed to update screen time policy");
  }
};

// DELETE POLICY
export const deletePolicy = async (req, res) => {
  try {
    const { deviceId } = req.params;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can delete policy");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const existingPolicy = await getPolicyByDevice(deviceId);

    if (!existingPolicy) {
      return sendError(res, 404, "Screen time policy not found");
    }

    await prisma.screenTimePolicy.delete({
      where: { deviceId },
    });

    return res.status(200).json({
      success: true,
      message: "Screen time policy deleted successfully",
    });
  } catch (error) {
    console.error("deletePolicy:", error);
    return sendError(res, 500, "Failed to delete screen time policy");
  }
};

// ==========================================
// INDIVIDUAL APP LIMITS
// ==========================================

// GET APP LIMITS
export const getAppLimits = async (req, res) => {
  try {
    const { deviceId } = req.params;

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const policy = await getPolicyByDevice(deviceId);

    if (!policy) {
      return res.status(200).json({
        success: true,
        message: "No screen time policy found",
        data: [],
      });
    }

    const appLimits = await prisma.perAppLimit.findMany({
      where: {
        screenTimePolicyId: policy.id,
      },
      orderBy: {
        appIdentifier: "asc",
      },
    });

    return res.status(200).json({
      success: true,
      message: "App limits fetched successfully",
      data: appLimits,
    });
  } catch (error) {
    console.error("getAppLimits:", error);
    return sendError(res, 500, "Failed to fetch app limits");
  }
};

// CREATE APP LIMIT
export const createAppLimit = async (req, res) => {
  try {
    const { deviceId } = req.params;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can create app limits");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const policy = await getPolicyByDevice(deviceId);

    if (!policy) {
      return sendError(
        res,
        404,
        "Create screen time policy before adding app limits",
      );
    }

    const { appIdentifier, limitMinutes } = req.body;

    const existingLimit = await prisma.perAppLimit.findUnique({
      where: {
        screenTimePolicyId_appIdentifier: {
          screenTimePolicyId: policy.id,
          appIdentifier,
        },
      },
    });

    if (existingLimit) {
      return sendError(res, 409, "App limit already exists");
    }

    const appLimit = await prisma.perAppLimit.create({
      data: {
        screenTimePolicyId: policy.id,
        appIdentifier,
        limitMinutes,
      },
    });

    return res.status(201).json({
      success: true,
      message: "App limit created successfully",
      data: appLimit,
    });
  } catch (error) {
    console.error("createAppLimit:", error);
    return sendError(res, 500, "Failed to create app limit");
  }
};

// UPDATE APP LIMIT
export const updateAppLimit = async (req, res) => {
  try {
    const { deviceId, limitId } = req.params;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can update app limits");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const policy = await getPolicyByDevice(deviceId);

    if (!policy) {
      return sendError(res, 404, "Screen time policy not found");
    }

    const existingLimit = await prisma.perAppLimit.findFirst({
      where: {
        id: limitId,
        screenTimePolicyId: policy.id,
      },
    });

    if (!existingLimit) {
      return sendError(res, 404, "App limit not found");
    }

    const appLimit = await prisma.perAppLimit.update({
      where: { id: limitId },
      data: {
        limitMinutes: req.body.limitMinutes,
      },
    });

    return res.status(200).json({
      success: true,
      message: "App limit updated successfully",
      data: appLimit,
    });
  } catch (error) {
    console.error("updateAppLimit:", error);
    return sendError(res, 500, "Failed to update app limit");
  }
};

// DELETE APP LIMIT
export const deleteAppLimit = async (req, res) => {
  try {
    const { deviceId, limitId } = req.params;

    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can delete app limits");
    }

    const access = await getDeviceAccess(deviceId, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const policy = await getPolicyByDevice(deviceId);

    if (!policy) {
      return sendError(res, 404, "Screen time policy not found");
    }

    const existingLimit = await prisma.perAppLimit.findFirst({
      where: {
        id: limitId,
        screenTimePolicyId: policy.id,
      },
    });

    if (!existingLimit) {
      return sendError(res, 404, "App limit not found");
    }

    await prisma.perAppLimit.delete({
      where: { id: limitId },
    });

    return res.status(200).json({
      success: true,
      message: "App limit deleted successfully",
    });
  } catch (error) {
    console.error("deleteAppLimit:", error);
    return sendError(res, 500, "Failed to delete app limit");
  }
};
