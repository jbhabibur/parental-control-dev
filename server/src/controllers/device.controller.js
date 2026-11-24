import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// @desc    Check if a physical device is already locked to a role (PARENT or CHILD)
// @route   GET /api/device/role/:hardwareId
export const checkDeviceRole = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;

    if (!hardwareId) {
      return res.status(400).json({
        success: false,
        message: "Hardware ID parameter is required.",
      });
    }

    const record = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });

    if (!record) {
      return res.status(200).json({
        success: true,
        isRegistered: false,
        role: null,
      });
    }

    return res.status(200).json({
      success: true,
      isRegistered: true,
      role: record.role, // "PARENT" or "CHILD"
      deviceModel: record.deviceModel,
    });
  } catch (error) {
    next(error);
  }
};