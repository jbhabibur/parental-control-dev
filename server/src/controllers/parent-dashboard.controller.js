import { prisma } from "../config/database.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";

export const getParentDashboard = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized parent session.",
      });
    }

    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        email: true,
        devices: {
          orderBy: {
            createdAt: "desc",
          },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            isActive: true,
            isLocked: true,
            createdAt: true,
            apps: {
              select: {
                id: true,
                packageName: true,
                appName: true,
                isSystemApp: true,
                isEmergencyApp: true,
                isInstalled: true,
                isBlocked: true,
                isAlwaysAllowed: true,
                installedAt: true,
                uninstalledAt: true,
              },
              orderBy: {
                appName: "asc",
              },
            },
          },
        },
      },
    });

    if (!parent) {
      return res.status(404).json({
        success: false,
        message: "Parent account not found.",
      });
    }

    const devices = (parent.devices || []).map((device) => {
      const allApps = Array.isArray(device.apps) ? device.apps : [];
      const installedApps = allApps.filter((app) => Boolean(app.isInstalled));
      const uninstalledApps = allApps.filter((app) => !app.isInstalled);

      const {
        blockedPackages = [],
        allowedPackages = [],
        alwaysAllowedPackages = [],
      } = computeEffectiveAppLists(installedApps) || {};

      return {
        ...device,
        apps: undefined,
        appSummary: {
          total: allApps.length,
          installed: installedApps.length,
          uninstalled: uninstalledApps.length,
          blocked: blockedPackages.length,
          alwaysAllowed: alwaysAllowedPackages.length,
        },
        installedApps,
        uninstalledApps,
        blockedPackages,
        allowedPackages,
        alwaysAllowedPackages,
      };
    });

    return res.status(200).json({
      success: true,
      message: "Dashboard data fetched successfully.",
      data: {
        parent: {
          id: parent.id,
          email: parent.email,
        },
        summary: {
          totalDevices: devices.length,
          activeDevices: devices.filter((device) => Boolean(device.isActive))
            .length,
          totalInstalledApps: devices.reduce(
            (sum, device) => sum + device.appSummary.installed,
            0,
          ),
          totalUninstalledApps: devices.reduce(
            (sum, device) => sum + device.appSummary.uninstalled,
            0,
          ),
        },
        devices,
      },
    });
  } catch (error) {
    console.error("[PARENT DASHBOARD ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch dashboard data.",
      error: error?.message || "Unknown server error",
    });
  }
};
