import { prisma } from "../config/database.js";
import { getIO, broadcastUpdatedDevicePolicies } from "../config/socket.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";

// @desc    Create a permission request from Child device and alert Parent
// @route   POST /api/device/permission-request
export const createPermissionRequest = async (req, res, next) => {
  try {
    const {
      childDeviceId,
      hardwareId,
      sessionToken,
      type,
      packageName,
      appName,
      reason,
    } = req.body;

    if (!type || (!childDeviceId && !hardwareId)) {
      return res.status(400).json({
        success: false,
        message: "type and either childDeviceId or hardwareId are required.",
      });
    }

    const validTypes = ["APP_INSTALL", "APP_UNINSTALL", "APP_ACCESS"];

    if (!validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid request type. Allowed types: ${validTypes.join(", ")}`,
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: {
        id: true,
        hardwareId: true,
        sessionToken: true,
        deviceName: true,
        parentId: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (
      sessionToken &&
      childDevice.sessionToken &&
      childDevice.sessionToken !== sessionToken
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid child device session token.",
      });
    }

    if (type === "APP_ACCESS") {
      if (!packageName) {
        return res.status(400).json({
          success: false,
          message: "packageName is required for APP_ACCESS requests.",
        });
      }

      const childApp = await prisma.childApp.findFirst({
        where: {
          childDeviceId: childDevice.id,
          packageName,
          isInstalled: true,
        },
        select: {
          id: true,
          packageName: true,
        },
      });

      if (!childApp) {
        return res.status(404).json({
          success: false,
          message: "The requested app is not installed on this device.",
        });
      }
    }

    const existingPending = await prisma.permissionRequest.findFirst({
      where: {
        childDeviceId: childDevice.id,
        type,
        packageName: packageName || null,
        status: "PENDING",
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    const permissionRequest = existingPending
      ? await prisma.permissionRequest.update({
          where: {
            id: existingPending.id,
          },
          data: {
            appName: appName || existingPending.appName,
            reason: reason || existingPending.reason,
          },
        })
      : await prisma.permissionRequest.create({
          data: {
            childDeviceId: childDevice.id,
            type,
            packageName: packageName || null,
            appName: appName || null,
            reason: reason || null,
            status: "PENDING",
          },
        });

    try {
      const io = req.app.get("io") || getIO();

      const alertPayload = {
        request: permissionRequest,
        device: {
          id: childDevice.id,
          hardwareId: childDevice.hardwareId,
          deviceName: childDevice.deviceName,
        },
      };

      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:permission_request",
        alertPayload,
      );
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:permission_request",
        alertPayload,
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit parent:permission_request:",
        socketError.message,
      );
    }

    return res.status(existingPending ? 200 : 201).json({
      success: true,
      message: existingPending
        ? "Existing pending request updated."
        : "Permission request sent to parent.",
      request: permissionRequest,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent responds to a permission request and pushes updated policy to Child
// @route   POST /api/device/permission-request/:id/respond
export const respondToPermissionRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, unlockDurationMinutes } = req.body;

    const parentId = req.user?.id || req.parent?.id;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    if (!["APPROVED", "REJECTED"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be either APPROVED or REJECTED.",
      });
    }

    const existingRequest = await prisma.permissionRequest.findUnique({
      where: { id },
      include: {
        childDevice: {
          select: {
            id: true,
            hardwareId: true,
            parentId: true,
            isLocked: true,
            allowAppInstall: true,
            allowUninstall: true,
            installUnlockUntil: true,
          },
        },
      },
    });

    if (!existingRequest) {
      return res.status(404).json({
        success: false,
        message: "Permission request not found.",
      });
    }

    const childDevice = existingRequest.childDevice;

    if (childDevice.parentId !== parentId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to respond to this permission request.",
      });
    }

    if (existingRequest.status !== "PENDING") {
      return res.status(409).json({
        success: false,
        message: `This request has already been ${existingRequest.status.toLowerCase()}.`,
      });
    }

    if (
      status === "APPROVED" &&
      existingRequest.type === "APP_ACCESS" &&
      !existingRequest.packageName
    ) {
      return res.status(400).json({
        success: false,
        message: "APP_ACCESS request does not contain a packageName.",
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.permissionRequest.update({
        where: { id },
        data: { status },
      });

      let updatedDevice = null;

      if (status === "APPROVED") {
        if (
          existingRequest.type === "APP_ACCESS" &&
          existingRequest.packageName
        ) {
          const appUpdate = await tx.childApp.updateMany({
            where: {
              childDeviceId: childDevice.id,
              packageName: existingRequest.packageName,
              isInstalled: true,
            },
            data: {
              isBlocked: false,
            },
          });

          if (appUpdate.count === 0) {
            throw new Error(
              "The requested app is no longer installed on the child device.",
            );
          }
        }

        if (existingRequest.type === "APP_INSTALL") {
          const duration = Math.min(
            Math.max(Number(unlockDurationMinutes) || 15, 1),
            1440,
          );

          const unlockUntil = new Date(Date.now() + duration * 60 * 1000);

          updatedDevice = await tx.childDevice.update({
            where: { id: childDevice.id },
            data: {
              allowAppInstall: true,
              installUnlockUntil: unlockUntil,
            },
            select: {
              id: true,
              hardwareId: true,
              isLocked: true,
              allowAppInstall: true,
              allowUninstall: true,
              installUnlockUntil: true,
            },
          });

          if (existingRequest.packageName) {
            await tx.childApp.updateMany({
              where: {
                childDeviceId: childDevice.id,
                packageName: existingRequest.packageName,
              },
              data: {
                isBlocked: false,
              },
            });
          }
        }

        if (existingRequest.type === "APP_UNINSTALL") {
          updatedDevice = await tx.childDevice.update({
            where: { id: childDevice.id },
            data: {
              allowUninstall: true,
            },
            select: {
              id: true,
              hardwareId: true,
              isLocked: true,
              allowAppInstall: true,
              allowUninstall: true,
              installUnlockUntil: true,
            },
          });
        }
      }

      const latestApps = await tx.childApp.findMany({
        where: {
          childDeviceId: childDevice.id,
          isInstalled: true,
        },
        select: {
          packageName: true,
          isSystemApp: true,
          isEmergencyApp: true,
          isBlocked: true,
          isAlwaysAllowed: true,
        },
      });

      return {
        updatedRequest,
        updatedDevice,
        latestApps,
      };
    });

    const { blockedPackages, allowedPackages, alwaysAllowedPackages } =
      computeEffectiveAppLists(result.latestApps);

    const activeDeviceState = result.updatedDevice || childDevice;

    const policyPayload = {
      requestId: result.updatedRequest.id,
      type: "PERMISSION_RESPONSE",
      requestType: result.updatedRequest.type,
      packageName: result.updatedRequest.packageName,
      status: result.updatedRequest.status,

      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,

      isLocked: Boolean(activeDeviceState.isLocked),
      allowAppInstall: Boolean(activeDeviceState.allowAppInstall),
      allowUninstall: Boolean(activeDeviceState.allowUninstall),
      installUnlockUntil: activeDeviceState.installUnlockUntil || null,

      blockedPackages,
      allowedPackages,
      alwaysAllowedPackages,
    };

    try {
      const io = req.app.get("io") || getIO();

      io.to(`child_${childDevice.hardwareId}`).emit(
        "child:permission_response",
        policyPayload,
      );

      await broadcastUpdatedDevicePolicies(
        io,
        childDevice.id,
        parentId,
        childDevice.hardwareId,
        {
          type: "PERMISSION_RESPONSE",
          requestId: result.updatedRequest.id,
          requestType: result.updatedRequest.type,
          packageName: result.updatedRequest.packageName,
          status: result.updatedRequest.status,
        },
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit policy push to child:",
        socketError.message,
      );
    }

    return res.status(200).json({
      success: true,
      message: `Permission request ${status.toLowerCase()}.`,
      request: result.updatedRequest,
      devicePolicy: result.updatedDevice,
      policy: policyPayload,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get pending and historical permission requests for a child device
// @route   GET /api/device/permission-requests/:childDeviceId
export const getPermissionRequests = async (req, res, next) => {
  try {
    const { childDeviceId } = req.params;
    const { status } = req.query;

    const parentId = req.user?.id || req.parent?.id;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Parent authentication required.",
      });
    }

    if (!childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "childDeviceId parameter is required.",
      });
    }

    const childDevice = await prisma.childDevice.findUnique({
      where: { id: childDeviceId },
      select: {
        id: true,
        parentId: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (childDevice.parentId !== parentId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to this child device's requests.",
      });
    }

    const normalizedStatus = status ? String(status).toUpperCase() : null;

    if (
      normalizedStatus &&
      !["PENDING", "APPROVED", "REJECTED"].includes(normalizedStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid request status.",
      });
    }

    const whereClause = {
      childDeviceId,
      ...(normalizedStatus ? { status: normalizedStatus } : {}),
    };

    const requests = await prisma.permissionRequest.findMany({
      where: whereClause,
      orderBy: {
        createdAt: "desc",
      },
    });

    const pending = requests.filter((request) => request.status === "PENDING");
    const history = requests.filter((request) => request.status !== "PENDING");

    return res.status(200).json({
      success: true,
      total: requests.length,
      pendingCount: pending.length,
      pending,
      history,
      requests,
    });
  } catch (error) {
    next(error);
  }
};
