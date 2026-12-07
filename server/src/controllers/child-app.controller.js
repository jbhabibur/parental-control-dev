import { prisma } from "../config/database.js";
import {
  getIO,
  broadcastUpdatedDevicePolicies,
} from "../config/socket.js";
import { isExemptSystemOrDialerApp } from "../utils/app-policy.helper.js";

// ==========================================
// 1. SYNC INSTALLED APPS (Called by Child App via REST)
// ==========================================
export const syncChildApps = async (req, res) => {
  try {
    const { hardwareId, installedApps } = req.body;

    if (!hardwareId || !Array.isArray(installedApps)) {
      return res.status(400).json({
        success: false,
        message: "hardwareId and installedApps array are required.",
      });
    }

    const childDevice = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: {
        id: true,
        hardwareId: true,
        parentId: true,
        deviceName: true,
        installMode: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const activeInstallApprovals = await prisma.permissionRequest.findMany({
      where: {
        childDeviceId: childDevice.id,
        type: "APP_INSTALL",
        status: "APPROVED",
        expiresAt: { gt: new Date() },
      },
      select: { packageName: true, appName: true },
    });
    const approvedInstallPkgs = new Set(
      activeInstallApprovals.map((r) => r.packageName).filter(Boolean),
    );
    const approvedInstallNames = new Set(
      activeInstallApprovals
        .map((r) => r.appName && String(r.appName).trim().toLowerCase())
        .filter(Boolean),
    );

    const uniqueAppsMap = new Map();
    for (const app of installedApps) {
      if (app?.packageName && app?.appName) {
        const pkg = String(app.packageName);
        const isExempt = isExemptSystemOrDialerApp(app);
        const isApprovedInstall =
          childDevice.installMode === "ALLOW_ALL" ||
          approvedInstallPkgs.has(pkg) ||
          approvedInstallNames.has(String(app.appName).trim().toLowerCase());

        uniqueAppsMap.set(pkg, {
          childDeviceId: childDevice.id,
          packageName: pkg,
          appName: String(app.appName),
          appIconUrl: app.iconBase64 || app.appIconUrl || null,
          isSystemApp: Boolean(app.isSystemApp),
          isEmergencyApp: isExempt,
          isInstalled: true,
          isBlocked: !isExempt && !isApprovedInstall,
          isAlwaysAllowed: false,
        });
      }
    }

    const sanitizedApps = Array.from(uniqueAppsMap.values());
    const activePackageNames = sanitizedApps.map((app) => app.packageName);
    const nonSystemPackageNames = sanitizedApps
      .filter((app) => !app.isSystemApp)
      .map((app) => app.packageName);

    await prisma.$transaction(
      async (tx) => {
        // Remove stale headless system daemon rows that are no longer part of launchable apps
        await tx.childApp.deleteMany({
          where: {
            childDeviceId: childDevice.id,
            isSystemApp: true,
            packageName: {
              notIn: activePackageNames,
            },
          },
        });

        // Reclassify pre-installed launchable apps (e.g. YouTube, Gallery, Browser) that were
        // previously stored as system apps so Parent can manage (Allow/Block/Limit) them
        if (nonSystemPackageNames.length > 0) {
          await tx.childApp.updateMany({
            where: {
              childDeviceId: childDevice.id,
              packageName: { in: nonSystemPackageNames },
              isSystemApp: true,
            },
            data: {
              isSystemApp: false,
              isEmergencyApp: false,
            },
          });
        }

        await tx.childApp.updateMany({
          where: {
            childDeviceId: childDevice.id,
            isInstalled: true,
            packageName: {
              notIn: activePackageNames,
            },
          },
          data: {
            isInstalled: false,
            uninstalledAt: new Date(),
          },
        });

        await tx.childApp.updateMany({
          where: {
            childDeviceId: childDevice.id,
            packageName: {
              in: activePackageNames,
            },
            isInstalled: false,
          },
          data: {
            isInstalled: true,
            uninstalledAt: null,
          },
        });

        const approvedReinstalledPkgs = sanitizedApps
          .filter((a) => !a.isBlocked)
          .map((a) => a.packageName);
        if (approvedReinstalledPkgs.length > 0) {
          await tx.childApp.updateMany({
            where: {
              childDeviceId: childDevice.id,
              packageName: { in: approvedReinstalledPkgs },
              isInstalled: true,
            },
            data: { isBlocked: false },
          });
        }

        await tx.childApp.createMany({
          data: sanitizedApps,
          skipDuplicates: true,
        });
      },
      {
        maxWait: 10000,
        timeout: 20000,
      },
    );

    // Update appIconUrl in parallel batches outside the transaction for existing apps missing an icon
    const appsWithIcon = sanitizedApps.filter((a) => a.appIconUrl);
    if (appsWithIcon.length > 0) {
      const existingApps = await prisma.childApp.findMany({
        where: {
          childDeviceId: childDevice.id,
          packageName: { in: appsWithIcon.map((a) => a.packageName) },
        },
        select: { packageName: true, appIconUrl: true },
      });
      const existingIconMap = new Map(
        existingApps.map((a) => [a.packageName, a.appIconUrl]),
      );
      const toUpdate = appsWithIcon.filter(
        (a) => !existingIconMap.get(a.packageName),
      );
      for (let i = 0; i < toUpdate.length; i += 15) {
        const chunk = toUpdate.slice(i, i + 15);
        await Promise.all(
          chunk.map((appItem) =>
            prisma.childApp.updateMany({
              where: {
                childDeviceId: childDevice.id,
                packageName: appItem.packageName,
              },
              data: { appIconUrl: appItem.appIconUrl },
            }),
          ),
        );
      }
    }

    let policyPayload = null;
    try {
      const io = req.app.get("io") || getIO();
      policyPayload = await broadcastUpdatedDevicePolicies(
        io,
        childDevice.id,
        childDevice.parentId,
        childDevice.hardwareId,
        { type: "APPS_SYNCED" },
      );
    } catch (socketErr) {
      console.warn("[SOCKET WARN] syncChildApps broadcast:", socketErr.message);
    }

    console.log(
      `[REST] Synced ${sanitizedApps.length} apps (${appsWithIcon.length} with icons) for ${childDevice.deviceName}`,
    );

    return res.status(200).json({
      success: true,
      message: "Child apps synced successfully.",
      totalSynced: sanitizedApps.length,
      policy: policyPayload,
    });
  } catch (error) {
    console.error("Error in syncChildApps:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to sync child apps.",
    });
  }
};

// ==========================================
// 2. GET INSTALLED APPS (Called by Parent App)
// ==========================================
export const getChildInstalledApps = async (req, res) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    const device = await prisma.childDevice.findFirst({
      where: {
        id: deviceId,
        parentId,
      },
    });

    if (!device) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access or child device not found.",
      });
    }

    const apps = await prisma.childApp.findMany({
      where: {
        childDeviceId: deviceId,
        isInstalled: true,
      },
      orderBy: {
        appName: "asc",
      },
    });

    return res.status(200).json({
      success: true,
      totalCount: apps.length,
      apps,
    });
  } catch (error) {
    console.error("Error in getChildInstalledApps:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch installed apps.",
    });
  }
};

// ==========================================
// 3. GET UNINSTALLED APPS (Called by Parent App)
// ==========================================
export const getChildUninstalledApps = async (req, res) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.user?.id || req.parent?.id;

    const device = await prisma.childDevice.findFirst({
      where: {
        id: deviceId,
        parentId,
      },
    });

    if (!device) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access or child device not found.",
      });
    }

    const uninstalledApps = await prisma.childApp.findMany({
      where: {
        childDeviceId: deviceId,
        isInstalled: false,
        isSystemApp: false,
      },
      orderBy: {
        uninstalledAt: "desc",
      },
    });

    return res.status(200).json({
      success: true,
      totalCount: uninstalledApps.length,
      apps: uninstalledApps,
    });
  } catch (error) {
    console.error("Error in getChildUninstalledApps:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch uninstalled apps.",
    });
  }
};
