import { prisma } from "../config/database.js";
import { getIO, broadcastUpdatedDevicePolicies } from "../config/socket.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";
import { invalidateDevicePolicyCache } from "../utils/policy-cache.util.js";
import { pruneRestrictedPackagesFromLimitRules } from "./app-management.controller.js";

const VALID_TEMPORARY_DURATIONS = new Set([15, 30, 60, 120]);

/**
 * Sweep and expire any temporary app access unlocks whose temporaryUnlockUntil timestamp has passed.
 * Automatically restores the previous BLOCK policy in the database and notifies Child & Parent.
 */
export const expireTemporaryAppUnlocks = async (ioInstance = null) => {
  try {
    const now = new Date();
    const expiredApps = await prisma.childApp.findMany({
      where: {
        temporaryUnlockUntil: {
          not: null,
          lte: now,
        },
      },
      select: {
        id: true,
        childDeviceId: true,
        packageName: true,
        appName: true,
        childDevice: {
          select: {
            id: true,
            hardwareId: true,
            parentId: true,
          },
        },
      },
    });

    if (expiredApps.length === 0) return [];

    const expiredIds = expiredApps.map((a) => a.id);
    await prisma.childApp.updateMany({
      where: { id: { in: expiredIds } },
      data: {
        isBlocked: true,
        isAlwaysAllowed: false,
        temporaryUnlockUntil: null,
      },
    });

    const devicesMap = new Map();
    for (const app of expiredApps) {
      if (!app.childDevice) continue;
      const devId = app.childDevice.id;
      if (!devicesMap.has(devId)) {
        devicesMap.set(devId, {
          device: app.childDevice,
          packages: [],
        });
      }
      devicesMap.get(devId).packages.push(app.packageName);
    }

    const io = ioInstance || (() => {
      try {
        return getIO();
      } catch {
        return null;
      }
    })();

    if (io) {
      for (const { device, packages } of devicesMap.values()) {
        await broadcastUpdatedDevicePolicies(
          io,
          device.id,
          device.parentId,
          device.hardwareId,
          {
            type: "TEMPORARY_ACCESS_EXPIRED",
            expiredPackages: packages,
          },
        );
      }
    }

    return expiredApps;
  } catch (err) {
    console.warn("[expireTemporaryAppUnlocks WARN]:", err.message);
    return [];
  }
};

// @desc    Create an App Access / Permission request from Child device and alert Parent in real time
// @route   POST /api/device/permission-request
export const createPermissionRequest = async (req, res, next) => {
  try {
    const {
      childDeviceId,
      hardwareId,
      sessionToken,
      type = "APP_ACCESS",
      packageName,
      appName,
      reason,
    } = req.body;

    if (!childDeviceId && !hardwareId) {
      return res.status(400).json({
        success: false,
        message: "Either childDeviceId or hardwareId is required.",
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
        deviceModel: true,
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

    let resolvedAppName = appName || packageName || null;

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
          appName: true,
          isSystemApp: true,
          isEmergencyApp: true,
          isAlwaysAllowed: true,
          isBlocked: true,
        },
      });

      if (childApp) {
        resolvedAppName = childApp.appName || resolvedAppName;
        if (isExemptSystemOrDialerApp(childApp) || childApp.isAlwaysAllowed) {
          return res.status(400).json({
            success: false,
            message: "This app is already allowed and does not require a request.",
          });
        }
      }
    }

    // Prevent duplicate pending requests for the same app and device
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

    if (existingPending) {
      try {
        const io = req.app?.get("io") || getIO();
        const alertPayload = {
          request: existingPending,
          device: {
            id: childDevice.id,
            hardwareId: childDevice.hardwareId,
            deviceName: childDevice.deviceName,
            deviceModel: childDevice.deviceModel,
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
      } catch {}

      return res.status(200).json({
        success: true,
        alreadyPending: true,
        message: "A request for this app is already pending parent approval.",
        request: existingPending,
      });
    }

    // Note: Creating a PENDING request never modifies the effective app policy
    const permissionRequest = await prisma.permissionRequest.create({
      data: {
        childDeviceId: childDevice.id,
        type,
        packageName: packageName || null,
        appName: resolvedAppName,
        reason:
          reason ||
          (resolvedAppName
            ? `Child requested permission to access ${resolvedAppName}.`
            : "Child requested app access."),
        status: "PENDING",
      },
    });

    await invalidateDevicePolicyCache(childDevice.id, childDevice.hardwareId);

    try {
      const io = req.app?.get("io") || getIO();
      const alertPayload = {
        request: permissionRequest,
        device: {
          id: childDevice.id,
          hardwareId: childDevice.hardwareId,
          deviceName: childDevice.deviceName,
          deviceModel: childDevice.deviceModel,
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

    return res.status(201).json({
      success: true,
      alreadyPending: false,
      message: "Permission request sent to parent.",
      request: permissionRequest,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent responds to a permission request (Approve Temporary / Approve Permanent / Reject)
// @route   POST /api/device/permission-request/:id/respond
export const respondToPermissionRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      status,
      approvalType = "TEMPORARY",
      durationMinutes,
      unlockDurationMinutes,
    } = req.body;

    const parentId =
      req.user?.id || req.parent?.id || req.userId || req.parentId;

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

    const normalizedApprovalType =
      status === "APPROVED"
        ? String(approvalType || "TEMPORARY").toUpperCase()
        : null;

    if (
      status === "APPROVED" &&
      !["TEMPORARY", "PERMANENT"].includes(normalizedApprovalType)
    ) {
      return res.status(400).json({
        success: false,
        message: "approvalType must be either TEMPORARY or PERMANENT.",
      });
    }

    const rawDuration = Number(durationMinutes ?? unlockDurationMinutes ?? 15);
    const resolvedDurationMinutes = VALID_TEMPORARY_DURATIONS.has(rawDuration)
      ? rawDuration
      : 15;

    const existingRequest = await prisma.permissionRequest.findUnique({
      where: { id },
      include: {
        childDevice: {
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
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

    const now = new Date();
    const expiresAt =
      status === "APPROVED" && normalizedApprovalType === "TEMPORARY"
        ? new Date(now.getTime() + resolvedDurationMinutes * 60 * 1000)
        : null;

    const result = await prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.permissionRequest.update({
        where: { id },
        data: {
          status,
          approvalType:
            status === "APPROVED" ? normalizedApprovalType : null,
          approvedDurationMinutes:
            status === "APPROVED" && normalizedApprovalType === "TEMPORARY"
              ? resolvedDurationMinutes
              : null,
          expiresAt,
          respondedAt: now,
        },
      });

      // Also resolve any other duplicate PENDING requests for the same app on this device
      if (existingRequest.packageName) {
        await tx.permissionRequest.updateMany({
          where: {
            childDeviceId: childDevice.id,
            type: existingRequest.type,
            packageName: existingRequest.packageName,
            status: "PENDING",
            id: { not: id },
          },
          data: {
            status,
            approvalType:
              status === "APPROVED" ? normalizedApprovalType : null,
            approvedDurationMinutes:
              status === "APPROVED" && normalizedApprovalType === "TEMPORARY"
                ? resolvedDurationMinutes
                : null,
            expiresAt,
            respondedAt: now,
          },
        });
      }

      let updatedDevice = null;

      if (status === "APPROVED") {
        if (
          existingRequest.type === "APP_ACCESS" &&
          existingRequest.packageName
        ) {
          if (normalizedApprovalType === "PERMANENT") {
            // Option B: Permanent Access -> Remove BLOCK, add to Always Allowed, prune from AppLimitRules
            await tx.childApp.updateMany({
              where: {
                childDeviceId: childDevice.id,
                packageName: existingRequest.packageName,
              },
              data: {
                isBlocked: false,
                isAlwaysAllowed: true,
                temporaryUnlockUntil: null,
              },
            });

            await pruneRestrictedPackagesFromLimitRules(
              tx,
              childDevice.id,
              new Set([existingRequest.packageName]),
            );
          } else {
            // Option A: Temporary Access -> Keep underlying BLOCK policy (isBlocked: true, isAlwaysAllowed: false)
            // and set temporaryUnlockUntil so it automatically restores BLOCK when expired
            await tx.childApp.updateMany({
              where: {
                childDeviceId: childDevice.id,
                packageName: existingRequest.packageName,
              },
              data: {
                isBlocked: true,
                isAlwaysAllowed: false,
                temporaryUnlockUntil: expiresAt,
              },
            });
          }
        }

        if (existingRequest.type === "APP_INSTALL") {
          const unlockUntil =
            expiresAt ||
            new Date(now.getTime() + resolvedDurationMinutes * 60 * 1000);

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
      // When status === "REJECTED": do NOT modify ChildApp at all (existing BLOCK policy stays intact)

      const [latestApps, activeRules] = await Promise.all([
        tx.childApp.findMany({
          where: {
            childDeviceId: childDevice.id,
            isInstalled: true,
          },
        }),
        tx.appLimitRule.findMany({
          where: {
            childDeviceId: childDevice.id,
            isActive: true,
          },
        }),
      ]);

      return {
        updatedRequest,
        updatedDevice,
        latestApps,
        activeRules,
      };
    });

    const {
      systemProtectedPackages,
      blockedPackages,
      allowedPackages,
      alwaysAllowedPackages,
      limitedPackages,
      temporarilyUnlockedPackages,
      temporaryUnlocks,
      enrichedApps,
    } = computeEffectiveAppLists(result.latestApps, result.activeRules);

    const activeDeviceState = result.updatedDevice || childDevice;

    const policyPayload = {
      requestId: result.updatedRequest.id,
      type: "PERMISSION_RESPONSE",
      requestType: result.updatedRequest.type,
      packageName: result.updatedRequest.packageName,
      appName: result.updatedRequest.appName,
      status: result.updatedRequest.status,
      approvalType: result.updatedRequest.approvalType,
      approvedDurationMinutes: result.updatedRequest.approvedDurationMinutes,
      expiresAt: result.updatedRequest.expiresAt
        ? result.updatedRequest.expiresAt.toISOString()
        : null,

      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,

      isLocked: Boolean(activeDeviceState.isLocked),
      allowAppInstall: Boolean(activeDeviceState.allowAppInstall),
      allowUninstall: Boolean(activeDeviceState.allowUninstall),
      installUnlockUntil: activeDeviceState.installUnlockUntil || null,

      apps: enrichedApps,
      systemProtectedPackages,
      blockedPackages,
      allowedPackages,
      alwaysAllowedPackages,
      limitedPackages,
      temporarilyUnlockedPackages,
      temporaryUnlocks,
      appLimitRules: result.activeRules,
    };

    try {
      const io = req.app?.get("io") || getIO();

      io.to(`device:${childDevice.id}`).emit(
        "child:permission_response",
        policyPayload,
      );
      io.to(`child_${childDevice.hardwareId}`).emit(
        "child:permission_response",
        policyPayload,
      );

      io.to(`parent:${parentId}`).emit("parent:permission_request_updated", {
        request: result.updatedRequest,
        deviceId: childDevice.id,
      });
      io.to(`parent_${parentId}`).emit("parent:permission_request_updated", {
        request: result.updatedRequest,
        deviceId: childDevice.id,
      });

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
          approvalType: result.updatedRequest.approvalType,
          approvedDurationMinutes:
            result.updatedRequest.approvedDurationMinutes,
          expiresAt: result.updatedRequest.expiresAt
            ? result.updatedRequest.expiresAt.toISOString()
            : null,
        },
      );
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit policy push to child:",
        socketError.message,
      );
    }

    // Schedule an exact timeout in addition to the periodic sweep when temporary access is granted
    if (
      status === "APPROVED" &&
      normalizedApprovalType === "TEMPORARY" &&
      expiresAt
    ) {
      const delayMs = Math.max(1000, expiresAt.getTime() - Date.now() + 250);
      setTimeout(() => {
        expireTemporaryAppUnlocks().catch(() => null);
      }, delayMs);
    }

    return res.status(200).json({
      success: true,
      message:
        status === "REJECTED"
          ? "Request rejected. Block policy remains active."
          : normalizedApprovalType === "PERMANENT"
            ? "Permanently approved and added to Always Allowed."
            : `Temporarily approved for ${resolvedDurationMinutes} minutes.`,
      request: result.updatedRequest,
      devicePolicy: result.updatedDevice,
      policy: policyPayload,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get pending and historical permission requests for a child device (or all parent devices)
// @route   GET /api/device/permission-requests/:childDeviceId
export const getPermissionRequests = async (req, res, next) => {
  try {
    await expireTemporaryAppUnlocks();

    const { childDeviceId } = req.params;
    const { status } = req.query;

    const parentId =
      req.user?.id || req.parent?.id || req.userId || req.parentId;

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
        deviceName: true,
        deviceModel: true,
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
