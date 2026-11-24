import { prisma } from "../config/database.js";

export const getMyDevicePermissions = async (req, res, next) => {
  try {
    const permissions = await prisma.devicePermission.findMany({
      where: {
        deviceId: req.device.id,
      },
      select: {
        id: true,
        permissionType: true,
        allowed: true,
        updatedAt: true,
      },
      orderBy: {
        permissionType: "asc",
      },
    });

    return res.status(200).json({
      success: true,
      message: "Device permissions retrieved successfully",
      data: permissions,
    });
  } catch (error) {
    next(error);
  }
};
