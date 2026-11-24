import { prisma } from "../config/database.js";

// Get screen time policy for authenticated child device
export const getDeviceScreenTimePolicy = async (req, res, next) => {
  try {
    const deviceId = req.device.id;

    const policy = await prisma.screenTimePolicy.findUnique({
      where: {
        deviceId,
      },
      select: {
        id: true,
        childId: true,
        deviceId: true,
        enabled: true,
        dailyLimitMinutes: true,
        bedtimeStart: true,
        bedtimeEnd: true,
        timezone: true,
        perAppLimits: {
          select: {
            id: true,
            appIdentifier: true,
            limitMinutes: true,
          },
        },
        updatedAt: true,
      },
    });

    if (!policy) {
      return res.status(404).json({
        success: false,
        message: "Screen time policy not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Screen time policy retrieved successfully",
      data: policy,
    });
  } catch (error) {
    next(error);
  }
};
