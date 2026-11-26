import { prisma } from "../config/database.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";
import { cacheDevicePolicy } from "../utils/policy-cache.util.js";

const getTodayIsoDate = () => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

export const getParentDashboard = async (req, res) => {
  try {
    const parentId = req.parent?.id || req.user?.id;

    if (!parentId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized parent session.",
      });
    }

    const todayDate = getTodayIsoDate();

    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        email: true,
        name: true,
        devices: {
          orderBy: {
            createdAt: "desc",
          },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            osVersion: true,
            isActive: true,
            isLocked: true,
            allowAppInstall: true,
            allowUninstall: true,
            installUnlockUntil: true,
            lastLatitude: true,
            lastLongitude: true,
            lastSyncedAt: true,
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
            appLimitRules: {
              where: { isActive: true },
              orderBy: { createdAt: "desc" },
            },
            usageSessions: {
              where: { date: todayDate },
              select: {
                packageName: true,
                durationMinutes: true,
              },
            },
            permissionRequests: {
              where: { status: "PENDING" },
              select: {
                id: true,
                type: true,
                packageName: true,
                appName: true,
                createdAt: true,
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

    const devices = await Promise.all(
      (parent.devices || []).map(async (device) => {
        const allApps = Array.isArray(device.apps) ? device.apps : [];
        const installedApps = allApps.filter((app) => Boolean(app.isInstalled));
        const uninstalledApps = allApps
          .filter((app) => !app.isInstalled && !app.isSystemApp)
          .sort((a, b) => {
            const timeA = a.uninstalledAt
              ? new Date(a.uninstalledAt).getTime()
              : 0;
            const timeB = b.uninstalledAt
              ? new Date(b.uninstalledAt).getTime()
              : 0;
            return timeB - timeA;
          });

        const {
          systemProtectedPackages = [],
          blockedPackages = [],
          allowedPackages = [],
          alwaysAllowedPackages = [],
          limitedPackages = [],
          enrichedApps = installedApps,
        } = computeEffectiveAppLists(
          installedApps,
          device.appLimitRules || [],
        ) || {};

        const todayUsageByPackage = {};
        if (Array.isArray(device.usageSessions)) {
          for (const session of device.usageSessions) {
            todayUsageByPackage[session.packageName] =
              (todayUsageByPackage[session.packageName] || 0) +
              session.durationMinutes;
          }
        }

        const pendingRequestsCount = Array.isArray(device.permissionRequests)
          ? device.permissionRequests.length
          : 0;
        const deviceOnCount = device.isActive ? 1 : 0;

        // Warm L1/Redis policy cache for this device
        await cacheDevicePolicy(device.id, device.hardwareId, {
          deviceId: device.id,
          hardwareId: device.hardwareId,
          isLocked: Boolean(device.isLocked),
          allowAppInstall: Boolean(device.allowAppInstall),
          allowUninstall: Boolean(device.allowUninstall),
          apps: enrichedApps,
          systemProtectedPackages,
          blockedPackages,
          allowedPackages,
          alwaysAllowedPackages,
          limitedPackages,
          appLimitRules: device.appLimitRules || [],
          updatedAt: new Date().toISOString(),
        });

        const {
          apps: _omittedApps,
          usageSessions: _omittedUsage,
          permissionRequests: _omittedReqs,
          ...deviceMeta
        } = device;

        return {
          ...deviceMeta,
          appSummary: {
            total: allApps.length,
            installed: enrichedApps.length,
            uninstalled: uninstalledApps.length,
            blocked: blockedPackages.length,
            alwaysAllowed: alwaysAllowedPackages.length,
            limited: limitedPackages.length,
          },
          alertSummary: {
            unreadCount: pendingRequestsCount + deviceOnCount,
            pendingRequestsCount,
            deviceOnCount,
            missingPermissionsCount: 0,
            lastTurnedOnText: device.lastSyncedAt
              ? `Last active ${new Date(device.lastSyncedAt).toLocaleTimeString(
                  [],
                  { hour: "2-digit", minute: "2-digit" },
                )}`
              : `Device ${device.deviceName} is linked`,
          },
          installedApps: enrichedApps,
          uninstalledApps,
          systemProtectedPackages,
          blockedPackages,
          allowedPackages,
          alwaysAllowedPackages,
          limitedPackages,
          appLimitRules: device.appLimitRules || [],
          todayUsageByPackage,
        };
      }),
    );

    return res.status(200).json({
      success: true,
      message: "Dashboard data fetched successfully.",
      data: {
        parent: {
          id: parent.id,
          email: parent.email,
          name: parent.name || null,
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
