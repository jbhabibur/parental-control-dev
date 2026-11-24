import { prisma } from "../config/database.js";

// ==========================================
// 1. SYNC INSTALLED APPS (Called by Child App)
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
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const activePackageNames = installedApps.map((app) => app.packageName);

    await prisma.$transaction(async (tx) => {
      // Mark apps that were previously installed but are now missing as uninstalled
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

      // Upsert all currently installed apps
      for (const app of installedApps) {
        await tx.childApp.upsert({
          where: {
            childDeviceId_packageName: {
              childDeviceId: childDevice.id,
              packageName: app.packageName,
            },
          },
          update: {
            appName: app.appName,
            isSystemApp: Boolean(app.isSystemApp),
            isInstalled: true,
            uninstalledAt: null,
          },
          create: {
            childDeviceId: childDevice.id,
            packageName: app.packageName,
            appName: app.appName,
            isSystemApp: Boolean(app.isSystemApp),
            isInstalled: true,
          },
        });
      }
    });

    return res.status(200).json({
      success: true,
      message: "Child apps synced successfully.",
      totalSynced: installedApps.length,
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
    const parentId = req.user?.id; // Set by your parent auth middleware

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
    const parentId = req.user?.id;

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
