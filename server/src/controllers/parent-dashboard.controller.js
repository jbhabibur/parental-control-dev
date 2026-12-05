import { prisma } from "../config/database.js";
import { computeEffectiveAppLists } from "../utils/app-policy.helper.js";
import { cacheDevicePolicy, getRedisOrMemory } from "../config/redis.js";
import {
  getScreenEvents,
  getGalleryPhotos,
  getDevicePermissionStatus,
} from "../utils/live-store.util.js";
import { expireTemporaryAppUnlocks } from "./permission-request.controller.js";

const getTodayIsoDate = () => {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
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

    await expireTemporaryAppUnlocks();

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
            lockPin: true,
            isInternetBlocked: true,
            allowAppInstall: true,
            allowUninstall: true,
            installMode: true,
            uninstallMode: true,
            isDeviceOwner: true,
            installUnlockUntil: true,
            batteryLevel: true,
            isCharging: true,
            networkType: true,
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
                appIconUrl: true,
                temporaryUnlockUntil: true,
                uninstallUnlockUntil: true,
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
                startTime: true,
                endTime: true,
                durationMinutes: true,
              },
            },
            permissionRequests: {
              orderBy: { createdAt: "desc" },
              take: 30,
              select: {
                id: true,
                childDeviceId: true,
                type: true,
                packageName: true,
                appName: true,
                reason: true,
                status: true,
                approvalType: true,
                approvedDurationMinutes: true,
                expiresAt: true,
                respondedAt: true,
                createdAt: true,
              },
            },
            safeBrowsingConfig: true,
            websiteRules: {
              where: { isActive: true },
              select: { ruleType: true },
            },
            browsingHistory: {
              orderBy: { visitedAt: "desc" },
              take: 1,
              select: {
                domain: true,
                action: true,
                visitedAt: true,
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
          temporarilyUnlockedPackages = [],
          temporaryUnlocks = {},
          uninstallUnlockedPackages = [],
          uninstallUnlocks = {},
          enrichedApps = installedApps,
        } = computeEffectiveAppLists(
          installedApps,
          device.appLimitRules || [],
        ) || {};

        const todayUsageSecondsByPackage = {};
        if (Array.isArray(device.usageSessions)) {
          for (const session of device.usageSessions) {
            const diff =
              session.startTime && session.endTime
                ? new Date(session.endTime).getTime() -
                new Date(session.startTime).getTime()
                : 0;
            const secs =
              diff >= 1000
                ? Math.round(diff / 1000)
                : Math.max(0, (session.durationMinutes || 0) * 60);
            todayUsageSecondsByPackage[session.packageName] =
              (todayUsageSecondsByPackage[session.packageName] || 0) + secs;
          }
        }

        const todayUsageByPackage = {};
        for (const [pkg, secs] of Object.entries(todayUsageSecondsByPackage)) {
          todayUsageByPackage[pkg] = Math.floor(secs / 60);
        }

        const allRequests = Array.isArray(device.permissionRequests)
          ? device.permissionRequests
          : [];
        const pendingRequests = allRequests.filter(
          (r) => r.status === "PENDING",
        );
        const pendingRequestsCount = pendingRequests.length;
        const deviceOnCount = device.isActive ? 1 : 0;

        // Warm L1/Redis policy cache for this device
        await cacheDevicePolicy(device.id, device.hardwareId, {
          deviceId: device.id,
          hardwareId: device.hardwareId,
          isLocked: Boolean(device.isLocked),
          allowAppInstall: Boolean(device.allowAppInstall),
          allowUninstall: Boolean(device.allowUninstall),
          installMode: device.installMode || "BLOCK_ALL",
          uninstallMode: device.uninstallMode || "BLOCK_ALL",
          isDeviceOwner: Boolean(device.isDeviceOwner),
          apps: enrichedApps,
          systemProtectedPackages,
          blockedPackages,
          allowedPackages,
          alwaysAllowedPackages,
          limitedPackages,
          temporarilyUnlockedPackages,
          temporaryUnlocks,
          uninstallUnlockedPackages,
          uninstallUnlocks,
          pendingRequestPackages: pendingRequests
            .map((r) => r.packageName)
            .filter(Boolean),
          appLimitRules: device.appLimitRules || [],
          updatedAt: new Date().toISOString(),
        });

        const {
          apps: _omittedApps,
          usageSessions: _omittedUsage,
          safeBrowsingConfig: _sbCfg,
          websiteRules: _sbRules,
          browsingHistory: _sbHist,
          ...deviceMeta
        } = device;

        const [totalHistoryCount, blockedHistoryCount] = await Promise.all([
          prisma.browsingHistory.count({ where: { childDeviceId: device.id } }),
          prisma.browsingHistory.count({ where: { childDeviceId: device.id, action: "BLOCKED" } }),
        ]);
        const sbRulesArr = Array.isArray(_sbRules) ? _sbRules : [];
        const latestVisit = Array.isArray(_sbHist) && _sbHist.length > 0 ? _sbHist[0] : null;
        const pendingWebsiteRequestsCount = allRequests.filter(
          (r) => r.type === "WEBSITE_ACCESS" && r.status === "PENDING",
        ).length;
        const safeBrowsingSummary = {
          safeSearchEnabled: Boolean(_sbCfg?.safeSearchEnabled ?? true),
          externalBrowserProtection: Boolean(_sbCfg?.externalBrowserProtection ?? true),
          blockExternalBrowsers: Boolean(_sbCfg?.blockExternalBrowsers ?? false),
          blockIncognitoAndDoh: Boolean(_sbCfg?.blockIncognitoAndDoh ?? true),
          blockVpnsAndProxies: Boolean(_sbCfg?.blockVpnsAndProxies ?? true),
          dohConfigured: Boolean(_sbCfg?.dohEndpoint),
          dotConfigured: Boolean(_sbCfg?.dotHostname),
          blockedDomainsCount: sbRulesArr.filter((r) => r.ruleType === "BLOCK").length,
          allowedDomainsCount: sbRulesArr.filter((r) => r.ruleType === "ALLOW").length,
          totalHistoryCount,
          blockedHistoryCount,
          pendingRequestsCount: pendingWebsiteRequestsCount,
          lastVisitedDomain: latestVisit?.domain || null,
          lastVisitedAction: latestVisit?.action || null,
          lastVisitedAt: latestVisit?.visitedAt ? new Date(latestVisit.visitedAt).toISOString() : null,
        };

        const screenState = getScreenEvents(device.id);
        const permissionStatus = getDevicePermissionStatus(device.id);
        const dbGalleryRows = await prisma.childGalleryPhoto.findMany({
          where: {
            childDeviceId: device.id,
            deletedAt: null,
            pendingDelete: false,
          },
          orderBy: { takenAt: "desc" },
          take: 6,
          select: {
            mediaId: true,
            filename: true,
            mediaType: true,
            mimeType: true,
            takenAt: true,
            width: true,
            height: true,
            durationMs: true,
            fileSize: true,
            thumbnailBase64: true,
            highResBase64: true,
            filePath: true,
          },
        });
        const dbGalleryTotal = await prisma.childGalleryPhoto.count({
          where: {
            childDeviceId: device.id,
            deletedAt: null,
            pendingDelete: false,
          },
        });
        const fallbackGallery = getGalleryPhotos(device.id);
        const galleryPreview =
          dbGalleryRows.length > 0
            ? dbGalleryRows.map((r) => ({
              id: r.mediaId,
              filename: r.filename,
              mediaType: r.mediaType || "IMAGE",
              mimeType: r.mimeType || "image/jpeg",
              takenAt: Number(r.takenAt || 0),
              width: r.width || 0,
              height: r.height || 0,
              durationMs: Number(r.durationMs || 0),
              fileSize: Number(r.fileSize || 0),
              thumbnailBase64: r.thumbnailBase64,
              hasHighRes: Boolean(r.highResBase64 || r.filePath),
              fileUrl:
                r.filePath || r.highResBase64
                  ? `/api/device/${device.id}/gallery/${encodeURIComponent(r.mediaId)}/file`
                  : null,
            }))
            : fallbackGallery.photos.slice(0, 6);

        let currentAppPackage = null;
        let currentAppName = null;
        let currentAppUpdatedAt = null;
        try {
          const cachedAppRaw = await getRedisOrMemory(`child:current_app:${device.id}`);
          if (cachedAppRaw) {
            const parsed = JSON.parse(cachedAppRaw);
            currentAppPackage = parsed.currentAppPackage || null;
            currentAppName = parsed.currentAppName || null;
            currentAppUpdatedAt = parsed.updatedAt || null;
          }
        } catch {}

        return {
          ...deviceMeta,
          currentAppPackage,
          currentAppName,
          currentAppUpdatedAt,
          installMode: device.installMode || "BLOCK_ALL",
          uninstallMode: device.uninstallMode || "BLOCK_ALL",
          isDeviceOwner: Boolean(device.isDeviceOwner),
          isInternetBlocked: Boolean(device.isInternetBlocked),
          preventGalleryDelete: Boolean(device.preventGalleryDelete ?? true),
          screenState,
          gallerySummary: {
            total: dbGalleryTotal || fallbackGallery.photos.length,
            updatedAt: dbGalleryRows.length > 0 ? new Date().toISOString() : fallbackGallery.updatedAt,
            preview: galleryPreview,
          },
          permissionRequests: allRequests,
          appSummary: {
            total: allApps.length,
            installed: enrichedApps.length,
            uninstalled: uninstalledApps.length,
            blocked: blockedPackages.length,
            alwaysAllowed: alwaysAllowedPackages.length,
            limited: limitedPackages.length,
            temporarilyUnlocked: temporarilyUnlockedPackages.length,
            uninstallUnlocked: uninstallUnlockedPackages.length,
          },
          alertSummary: {
            unreadCount:
              pendingRequestsCount +
              deviceOnCount +
              (permissionStatus.missingPermissionsCount || 0),
            pendingRequestsCount,
            deviceOnCount,
            missingPermissionsCount: permissionStatus.missingPermissionsCount || 0,
            lastTurnedOnText: device.lastSyncedAt
              ? `Last active ${new Date(device.lastSyncedAt).toLocaleTimeString(
                [],
                { hour: "2-digit", minute: "2-digit" },
              )}`
              : `Device ${device.deviceName} is linked`,
          },
          permissionStatus,
          installedApps: enrichedApps,
          uninstalledApps,
          systemProtectedPackages,
          blockedPackages,
          allowedPackages,
          alwaysAllowedPackages,
          limitedPackages,
          temporarilyUnlockedPackages,
          temporaryUnlocks,
          uninstallUnlockedPackages,
          uninstallUnlocks,
          appLimitRules: device.appLimitRules || [],
          todayUsageByPackage,
          todayUsageSecondsByPackage,
          safeBrowsingSummary,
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