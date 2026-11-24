import { prisma } from "../config/database.js";

export const getParentDashboard = async (req, res) => {
  try {
    const parentId = req.parent.id;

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
            createdAt: true,

            apps: {
              select: {
                id: true,
                packageName: true,
                appName: true,
                isSystemApp: true,
                isInstalled: true,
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

    const devices = parent.devices.map((device) => {
      const installedApps = device.apps.filter((app) => app.isInstalled);

      const uninstalledApps = device.apps.filter((app) => !app.isInstalled);

      return {
        ...device,
        apps: undefined,

        appSummary: {
          total: device.apps.length,
          installed: installedApps.length,
          uninstalled: uninstalledApps.length,
        },

        installedApps,
        uninstalledApps,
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
          activeDevices: devices.filter((device) => device.isActive).length,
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
    });
  }
};
