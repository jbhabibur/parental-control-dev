import { prisma } from "../config/database.js";
import { getIO, broadcastUpdatedDevicePolicies } from "../config/socket.js";
import {
  computeEffectiveAppLists,
  isExemptSystemOrDialerApp,
} from "../utils/app-policy.helper.js";
import { invalidateDevicePolicyCache } from "../config/redis.js";
import { pruneRestrictedPackagesFromLimitRules } from "./app-management.controller.js";
import {
  broadcastSafeBrowsingPolicy,
  normalizeDomain,
  getMainDomain,
  syncBrowsingHistoryForDomain,
} from "./safe-browsing.controller.js";

const VALID_TEMPORARY_DURATIONS = new Set([1, 10, 15, 30, 60, 120]);

const STORE_ONLY_PACKAGES = new Set([
  "com.android.vending",
  "com.sec.android.app.samsungapps",
  "com.xiaomi.mipicks",
  "com.xiaomi.market",
  "com.oppo.market",
  "com.heytap.market",
  "com.oplus.appmarket",
  "com.vivo.appstore",
  "com.transsnet.store",
  "com.transsion.palmstore",
  "com.palm.store",
]);

/**
 * Fallback lookup when the Child device cancelled Play Store before Android created
 * a PackageInstaller session: fetches the top matching app packageId from Play Store search.
 */
const resolvePlayStorePackageByName = async (rawName) => {
  try {
    const clean = String(rawName || "").trim();
    if (
      !clean ||
      clean.length < 2 ||
      /^app install/i.test(clean) ||
      STORE_ONLY_PACKAGES.has(clean.toLowerCase())
    ) {
      return null;
    }
    const url = `https://play.google.com/store/search?q=${encodeURIComponent(clean)}&c=apps&hl=en&gl=us`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2200),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      },
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const match = html.match(/\/store\/apps\/details\?id=([a-zA-Z0-9._]+)/);
    const pkg = match?.[1] || null;
    if (!pkg || STORE_ONLY_PACKAGES.has(pkg.toLowerCase())) return null;
    return pkg;
  } catch {
    return null;
  }
};

const resolvePlayStoreTitleByPackage = async (packageName) => {
  try {
    const clean = String(packageName || "").trim();
    if (!clean || !clean.includes(".")) return null;
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(clean)}&hl=en&gl=us`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2200),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      },
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const ogMatch = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i);
    const titleRaw = ogMatch?.[1] || "";
    const cleaned = titleRaw
      .replace(/\s*-\s*Apps on Google Play\s*$/i, "")
      .trim();
    return cleaned.length >= 2 ? cleaned : null;
  } catch {
    return null;
  }
};

const PLAY_STORE_META_CACHE = new Map();
const PLAY_STORE_SEARCH_CACHE = new Map();
const PLAY_STORE_CACHE_TTL_MS = 30 * 60 * 1000;

const decodeHtmlEntities = (str = "") =>
  String(str)
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

const fetchPlayStoreAppMeta = async (packageName) => {
  try {
    const clean = String(packageName || "").trim();
    if (!clean || !clean.includes(".")) return null;
    const cached = PLAY_STORE_META_CACHE.get(clean);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(clean)}&hl=en&gl=us`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2500),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      },
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const titleMatch = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i);
    const imageMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);
    const titleRaw = decodeHtmlEntities(titleMatch?.[1] || "")
      .replace(/\s*-\s*Apps on Google Play\s*$/i, "")
      .trim();
    const meta = {
      packageName: clean,
      appName: titleRaw.length >= 2 ? titleRaw : clean,
      iconUrl: imageMatch?.[1] || null,
    };
    if (PLAY_STORE_META_CACHE.size > 400) {
      const oldestKey = PLAY_STORE_META_CACHE.keys().next().value;
      if (oldestKey) PLAY_STORE_META_CACHE.delete(oldestKey);
    }
    PLAY_STORE_META_CACHE.set(clean, {
      data: meta,
      expiresAt: Date.now() + PLAY_STORE_CACHE_TTL_MS,
    });
    return meta;
  } catch {
    return null;
  }
};

// @desc    Search relevant apps on Google Play Store for Child in-app install/uninstall requests
// @route   GET /api/device/playstore-search?q=facebook
export const searchPlayStoreApps = async (req, res, next) => {
  try {
    const q = String(req.query?.q || "").trim();
    if (q.length < 2) {
      return res.status(200).json({ success: true, apps: [] });
    }
    const cacheKey = q.toLowerCase();
    const cachedSearch = PLAY_STORE_SEARCH_CACHE.get(cacheKey);
    if (cachedSearch && cachedSearch.expiresAt > Date.now()) {
      return res.status(200).json({ success: true, apps: cachedSearch.apps });
    }
    const url = `https://play.google.com/store/search?q=${encodeURIComponent(q)}&c=apps&hl=en&gl=us`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      },
    });
    if (!resp.ok) {
      return res.status(200).json({ success: true, apps: [] });
    }
    const html = await resp.text();
    const pkgMatches = [...html.matchAll(/\/store\/apps\/details\?id=([a-zA-Z0-9._]+)/g)];
    const uniquePkgs = [];
    const seen = new Set(["com.childapp", "com.safebrowser"]);
    for (const m of pkgMatches) {
      const pkg = m[1];
      if (!pkg || !pkg.includes(".") || seen.has(pkg) || STORE_ONLY_PACKAGES.has(pkg.toLowerCase())) {
        continue;
      }
      seen.add(pkg);
      uniquePkgs.push(pkg);
      if (uniquePkgs.length >= 8) break;
    }

    const settled = await Promise.allSettled(
      uniquePkgs.map((pkg) => fetchPlayStoreAppMeta(pkg)),
    );
    const apps = settled
      .filter((r) => r.status === "fulfilled" && r.value)
      .map((r) => r.value);

    if (apps.length > 0) {
      if (PLAY_STORE_SEARCH_CACHE.size > 200) {
        const oldestKey = PLAY_STORE_SEARCH_CACHE.keys().next().value;
        if (oldestKey) PLAY_STORE_SEARCH_CACHE.delete(oldestKey);
      }
      PLAY_STORE_SEARCH_CACHE.set(cacheKey, {
        apps,
        expiresAt: Date.now() + PLAY_STORE_CACHE_TTL_MS,
      });
    }

    return res.status(200).json({ success: true, apps });
  } catch (error) {
    next(error);
  }
};

const resolveMainDomainSafe = (rawInput = "") => {
  if (typeof getMainDomain === "function") {
    return getMainDomain(rawInput) || normalizeDomain(rawInput);
  }
  const host = normalizeDomain(rawInput);
  if (!host) return "";
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  const twoPartTlds = new Set([
    "co.uk",
    "org.uk",
    "gov.uk",
    "ac.uk",
    "com.bd",
    "org.bd",
    "gov.bd",
    "edu.bd",
    "com.au",
    "co.in",
  ]);
  if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
};

/**
- Sweep and expire:
- 1) Temporary APP_ACCESS unlocks whose temporaryUnlockUntil timestamp has passed (restores BLOCK).
- 2) Temporary APP_UNINSTALL approvals whose 10-minute uninstallUnlockUntil / expiresAt has passed
-    without the app being uninstalled (restores setUninstallBlocked and marks request EXPIRED).
 */
export const expireTemporaryAppUnlocks = async (ioInstance = null) => {
  try {
    const now = new Date();
    const pendingCutoff = new Date(now.getTime() - 15 * 60 * 1000);

    const [
      expiredAccessApps,
      expiredAccessRequests,
      expiredUninstallApps,
      expiredUninstallRequests,
      expiredInstallDevices,
      expiredInstallRequests,
      expiredPendingInstallUninstallRequests,
    ] = await Promise.all([
      prisma.childApp.findMany({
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
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
      prisma.permissionRequest.findMany({
        where: {
          type: "APP_ACCESS",
          status: "APPROVED",
          approvalType: "TEMPORARY",
          expiresAt: {
            not: null,
            lte: now,
          },
        },
        include: {
          childDevice: {
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
      prisma.childApp.findMany({
        where: {
          uninstallUnlockUntil: {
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
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
      prisma.permissionRequest.findMany({
        where: {
          type: "APP_UNINSTALL",
          status: "APPROVED",
          expiresAt: {
            not: null,
            lte: now,
          },
        },
        include: {
          childDevice: {
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
      prisma.childDevice.findMany({
        where: {
          installUnlockUntil: {
            not: null,
            lte: now,
          },
        },
        select: { id: true, hardwareId: true, parentId: true },
      }),
      prisma.permissionRequest.findMany({
        where: {
          type: "APP_INSTALL",
          status: "APPROVED",
          expiresAt: {
            not: null,
            lte: now,
          },
        },
        include: {
          childDevice: {
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
      prisma.permissionRequest.findMany({
        where: {
          type: { in: ["APP_INSTALL", "APP_UNINSTALL"] },
          status: "PENDING",
          createdAt: { lte: pendingCutoff },
        },
        include: {
          childDevice: {
            select: { id: true, hardwareId: true, parentId: true },
          },
        },
      }),
    ]);

    if (
      expiredAccessApps.length === 0 &&
      expiredAccessRequests.length === 0 &&
      expiredUninstallApps.length === 0 &&
      expiredUninstallRequests.length === 0 &&
      expiredInstallDevices.length === 0 &&
      expiredInstallRequests.length === 0 &&
      expiredPendingInstallUninstallRequests.length === 0
    ) {
      return [];
    }

    if (expiredPendingInstallUninstallRequests.length > 0) {
      await prisma.permissionRequest.updateMany({
        where: {
          id: { in: expiredPendingInstallUninstallRequests.map((r) => r.id) },
        },
        data: { status: "EXPIRED" },
      });
    }

    if (expiredInstallDevices.length > 0) {
      await prisma.childDevice.updateMany({
        where: { id: { in: expiredInstallDevices.map((d) => d.id) } },
        data: {
          allowAppInstall: false,
          installUnlockUntil: null,
        },
      });
    }

    if (expiredInstallRequests.length > 0) {
      await prisma.permissionRequest.updateMany({
        where: { id: { in: expiredInstallRequests.map((r) => r.id) } },
        data: { status: "EXPIRED" },
      });
    }

    if (expiredAccessApps.length > 0) {
      await prisma.childApp.updateMany({
        where: { id: { in: expiredAccessApps.map((a) => a.id) } },
        data: {
          isBlocked: true,
          isAlwaysAllowed: false,
          temporaryUnlockUntil: null,
        },
      });
    }

    if (expiredAccessRequests.length > 0) {
      await prisma.permissionRequest.updateMany({
        where: { id: { in: expiredAccessRequests.map((r) => r.id) } },
        data: {
          status: "EXPIRED",
        },
      });
    }

    if (expiredUninstallApps.length > 0) {
      await prisma.childApp.updateMany({
        where: { id: { in: expiredUninstallApps.map((a) => a.id) } },
        data: {
          uninstallUnlockUntil: null,
        },
      });
    }

    if (expiredUninstallRequests.length > 0) {
      await prisma.permissionRequest.updateMany({
        where: { id: { in: expiredUninstallRequests.map((r) => r.id) } },
        data: {
          status: "EXPIRED",
        },
      });
    }

    const devicesMap = new Map();
    const registerDevice = (dev, pkg) => {
      if (!dev) return;
      if (!devicesMap.has(dev.id)) {
        devicesMap.set(dev.id, { device: dev, packages: new Set() });
      }
      if (pkg) devicesMap.get(dev.id).packages.add(pkg);
    };

    expiredAccessApps.forEach((a) =>
      registerDevice(a.childDevice, a.packageName),
    );
    expiredAccessRequests.forEach((r) =>
      registerDevice(r.childDevice, r.packageName),
    );
    expiredUninstallApps.forEach((a) =>
      registerDevice(a.childDevice, a.packageName),
    );
    expiredUninstallRequests.forEach((r) =>
      registerDevice(r.childDevice, r.packageName),
    );

    const io =
      ioInstance ||
      (() => {
        try {
          return getIO();
        } catch {
          return null;
        }
      })();

    if (io) {
      for (const req of expiredAccessRequests) {
        const expiredReq = { ...req, status: "EXPIRED" };
        if (req.childDevice) {
          io.to(`device:${req.childDevice.id}`).emit(
            "APP_ACCESS_APPROVAL_EXPIRED",
            {
              requestId: req.id,
              deviceId: req.childDevice.id,
              packageName: req.packageName,
              appName: req.appName,
              status: "EXPIRED",
            },
          );
          io.to(`child_${req.childDevice.hardwareId}`).emit(
            "APP_ACCESS_APPROVAL_EXPIRED",
            {
              requestId: req.id,
              deviceId: req.childDevice.id,
              packageName: req.packageName,
              appName: req.appName,
              status: "EXPIRED",
            },
          );
          io.to(`parent:${req.childDevice.parentId}`).emit(
            "parent:permission_request_updated",
            {
              request: expiredReq,
              deviceId: req.childDevice.id,
            },
          );
          io.to(`parent_${req.childDevice.parentId}`).emit(
            "parent:permission_request_updated",
            {
              request: expiredReq,
              deviceId: req.childDevice.id,
            },
          );
        }
      }

      for (const req of expiredUninstallRequests) {
        const expiredReq = { ...req, status: "EXPIRED" };
        if (req.childDevice) {
          io.to(`device:${req.childDevice.id}`).emit(
            "APP_UNINSTALL_APPROVAL_EXPIRED",
            {
              requestId: req.id,
              deviceId: req.childDevice.id,
              packageName: req.packageName,
              appName: req.appName,
              status: "EXPIRED",
            },
          );
          io.to(`child_${req.childDevice.hardwareId}`).emit(
            "APP_UNINSTALL_APPROVAL_EXPIRED",
            {
              requestId: req.id,
              deviceId: req.childDevice.id,
              packageName: req.packageName,
              appName: req.appName,
              status: "EXPIRED",
            },
          );
          io.to(`parent:${req.childDevice.parentId}`).emit(
            "parent:permission_request_updated",
            {
              request: expiredReq,
              deviceId: req.childDevice.id,
            },
          );
          io.to(`parent_${req.childDevice.parentId}`).emit(
            "parent:permission_request_updated",
            {
              request: expiredReq,
              deviceId: req.childDevice.id,
            },
          );
        }
      }

      for (const { device, packages } of devicesMap.values()) {
        await broadcastUpdatedDevicePolicies(
          io,
          device.id,
          device.parentId,
          device.hardwareId,
          {
            type: "TEMPORARY_ACCESS_EXPIRED",
            expiredPackages: Array.from(packages),
          },
        );
      }
    }

    return [...expiredAccessApps, ...expiredUninstallApps];
  } catch (err) {
    console.warn("[expireTemporaryAppUnlocks WARN]:", err.message);
    return [];
  }
};

// @desc    Create an App Access / App Uninstall / App Install / Website Access request from Child device
// @route   POST /api/device/permission-request
export const createPermissionRequest = async (req, res, next) => {
  try {
    // Run expiry sweep in background so request creation responds immediately
    expireTemporaryAppUnlocks().catch(() => null);

    const {
      childDeviceId,
      hardwareId,
      type = "APP_ACCESS",
      packageName,
      appName,
      appIconUrl,
      reason,
    } = req.body;

    if (!childDeviceId && !hardwareId) {
      return res.status(400).json({
        success: false,
        message: "Either childDeviceId or hardwareId is required.",
      });
    }

    const validTypes = [
      "APP_INSTALL",
      "APP_UNINSTALL",
      "APP_ACCESS",
      "WEBSITE_ACCESS",
    ];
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
        deviceName: true,
        deviceModel: true,
        parentId: true,
        installMode: true,
        uninstallMode: true,
      },
    });

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    if (type === "APP_UNINSTALL" && childDevice.uninstallMode === "BLOCK_ALL") {
      return res.status(403).json({
        success: false,
        code: "UNINSTALL_BLOCKED_BY_PARENT",
        message:
          "App uninstallation is strictly blocked by Parent (BLOCK_ALL mode).",
      });
    }

    if (type === "APP_INSTALL" && childDevice.installMode === "BLOCK_ALL") {
      return res.status(403).json({
        success: false,
        code: "INSTALL_BLOCKED_BY_PARENT",
        message:
          "App installation is strictly blocked by Parent (BLOCK_ALL mode).",
      });
    }

    let resolvedPackageName = packageName || null;
    let resolvedAppName = appName || packageName || null;
    let resolvedAppIconUrl = typeof appIconUrl === "string" && appIconUrl.trim() ? appIconUrl.trim() : null;

    // Normalize website access requests to main domain so rules & requests match cleanly
    if (type === "WEBSITE_ACCESS") {
      const mainDomain = resolveMainDomainSafe(packageName || appName || "");
      if (!mainDomain || !mainDomain.includes(".")) {
        return res.status(400).json({
          success: false,
          message: "Valid domain is required for WEBSITE_ACCESS requests.",
        });
      }
      resolvedPackageName = mainDomain;
      resolvedAppName = mainDomain;
    }

    if (type === "APP_UNINSTALL" && !resolvedPackageName && appName) {
      const matchedByName = await prisma.childApp.findFirst({
        where: {
          childDeviceId: childDevice.id,
          appName: { equals: String(appName).trim(), mode: "insensitive" },
          isInstalled: true,
        },
        select: { packageName: true, appName: true },
      });
      if (matchedByName) {
        resolvedPackageName = matchedByName.packageName;
        resolvedAppName = matchedByName.appName;
      }
    }

    if (
      type === "APP_INSTALL" &&
      (!resolvedPackageName || resolvedPackageName === "com.android.vending") &&
      resolvedAppName
    ) {
      if (resolvedPackageName === "com.android.vending") {
        resolvedPackageName = null;
      }
      const lookedUpPkg = await resolvePlayStorePackageByName(resolvedAppName);
      if (lookedUpPkg) {
        resolvedPackageName = lookedUpPkg;
      }
    } else if (
      type === "APP_INSTALL" &&
      resolvedPackageName &&
      (!resolvedAppName || resolvedAppName === resolvedPackageName)
    ) {
      const lookedUpTitle = await resolvePlayStoreTitleByPackage(resolvedPackageName);
      if (lookedUpTitle) {
        resolvedAppName = lookedUpTitle;
      }
    }

    if (type === "APP_ACCESS" || type === "APP_UNINSTALL") {
      if (!resolvedPackageName) {
        return res.status(400).json({
          success: false,
          message: `packageName is required for ${type} requests.`,
        });
      }

      if (
        type === "APP_UNINSTALL" &&
        (resolvedPackageName === "com.childapp" || resolvedPackageName === "com.safebrowser")
      ) {
        return res.status(403).json({
          success: false,
          message: "The Parental Control Child app cannot be uninstalled.",
        });
      }

      const childApp = await prisma.childApp.findFirst({
        where: {
          childDeviceId: childDevice.id,
          packageName: resolvedPackageName,
          isInstalled: true,
        },
        select: {
          id: true,
          packageName: true,
          appName: true,
          appIconUrl: true,
          isSystemApp: true,
          isEmergencyApp: true,
          isAlwaysAllowed: true,
          isBlocked: true,
        },
      });

      if (childApp) {
        resolvedAppName = childApp.appName || resolvedAppName;
        resolvedAppIconUrl = childApp.appIconUrl || null;
        if (
          type === "APP_ACCESS" &&
          (isExemptSystemOrDialerApp(childApp) || childApp.isAlwaysAllowed)
        ) {
          return res.status(400).json({
            success: false,
            message:
              "This app is already allowed and does not require a request.",
          });
        }
        if (type === "APP_UNINSTALL" && isExemptSystemOrDialerApp(childApp)) {
          return res.status(400).json({
            success: false,
            message:
              "System-critical and emergency applications cannot be uninstalled.",
          });
        }
      }
    }

    if (!resolvedAppIconUrl && resolvedPackageName && (type === "APP_INSTALL" || type === "APP_UNINSTALL")) {
      const cachedMeta = PLAY_STORE_META_CACHE.get(resolvedPackageName);
      if (cachedMeta?.data?.iconUrl) {
        resolvedAppIconUrl = cachedMeta.data.iconUrl;
      }
    }

    const existingPending = await prisma.permissionRequest.findFirst({
      where: {
        childDeviceId: childDevice.id,
        type,
        packageName: resolvedPackageName || null,
        ...(type === "APP_INSTALL" && resolvedAppName
          ? { appName: resolvedAppName }
          : {}),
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
          deviceId: childDevice.id,
          hardwareId: childDevice.hardwareId,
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
        if (type === "WEBSITE_ACCESS") {
          io.to(`parent_${childDevice.parentId}`).emit(
            "WEBSITE_ACCESS_REQUESTED",
            alertPayload,
          );
          io.to(`parent:${childDevice.parentId}`).emit(
            "WEBSITE_ACCESS_REQUESTED",
            alertPayload,
          );
        }
        if (type === "APP_UNINSTALL") {
          io.to(`parent_${childDevice.parentId}`).emit(
            "APP_UNINSTALL_REQUESTED",
            alertPayload,
          );
          io.to(`parent:${childDevice.parentId}`).emit(
            "APP_UNINSTALL_REQUESTED",
            alertPayload,
          );
        }
      } catch {}

      return res.status(200).json({
        success: true,
        alreadyPending: true,
        message:
          type === "WEBSITE_ACCESS"
            ? "A request for this website is already pending parent approval."
            : "A request for this app is already pending parent approval.",
        request: existingPending,
      });
    }

    const permissionRequest = await prisma.permissionRequest.create({
      data: {
        childDeviceId: childDevice.id,
        type,
        packageName: resolvedPackageName || null,
        appName: resolvedAppName,
        reason:
          reason ||
          (type === "WEBSITE_ACCESS"
            ? `Child requested access to ${resolvedAppName || "a website"}.`
            : type === "APP_UNINSTALL"
              ? `Child requested permission to uninstall ${resolvedAppName || "an app"}.`
              : `Child requested permission to access ${resolvedAppName || "an app"}.`),
        status: "PENDING",
      },
    });

    await invalidateDevicePolicyCache(childDevice.id, childDevice.hardwareId);

    try {
      const io = req.app?.get("io") || getIO();
      const alertPayload = {
        request: {
          ...permissionRequest,
          appIconUrl: resolvedAppIconUrl,
        },
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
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

      if (type === "WEBSITE_ACCESS") {
        io.to(`parent_${childDevice.parentId}`).emit(
          "WEBSITE_ACCESS_REQUESTED",
          alertPayload,
        );
        io.to(`parent:${childDevice.parentId}`).emit(
          "WEBSITE_ACCESS_REQUESTED",
          alertPayload,
        );
      }

      if (type === "APP_UNINSTALL") {
        io.to(`parent_${childDevice.parentId}`).emit(
          "APP_UNINSTALL_REQUESTED",
          alertPayload,
        );
        io.to(`parent:${childDevice.parentId}`).emit(
          "APP_UNINSTALL_REQUESTED",
          alertPayload,
        );
      }

      if (type === "WEBSITE_ACCESS") {
        await broadcastSafeBrowsingPolicy(req, childDevice);
      }
    } catch (socketError) {
      console.error(
        "[SOCKET] Failed to emit parent:permission_request:",
        socketError.message,
      );
    }

    return res.status(201).json({
      success: true,
      alreadyPending: false,
      message:
        type === "WEBSITE_ACCESS"
          ? "Website access request sent to parent."
          : type === "APP_UNINSTALL"
            ? "Uninstall request sent to parent for approval."
            : "Permission request sent to parent.",
      request: permissionRequest,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Parent responds to a permission request (APP_ACCESS / APP_UNINSTALL / APP_INSTALL / WEBSITE_ACCESS)
// @route   POST /api/device/permission-request/:id/respond
export const respondToPermissionRequest = async (req, res, next) => {
  try {
    await expireTemporaryAppUnlocks();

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
            installMode: true,
            uninstallMode: true,
            isDeviceOwner: true,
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

    const isUninstallReq = existingRequest.type === "APP_UNINSTALL";
    const isWebsiteReq = existingRequest.type === "WEBSITE_ACCESS";
    const normalizedApprovalType =
      status === "APPROVED"
        ? isUninstallReq
          ? "TEMPORARY"
          : String(approvalType || "TEMPORARY").toUpperCase()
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

    const defaultMins = 15;
    const rawDuration = Number(
      durationMinutes ?? unlockDurationMinutes ?? defaultMins,
    );
    const resolvedDurationMinutes = VALID_TEMPORARY_DURATIONS.has(rawDuration)
      ? rawDuration
      : defaultMins;

    if (
      status === "APPROVED" &&
      (existingRequest.type === "APP_ACCESS" || isUninstallReq) &&
      !existingRequest.packageName
    ) {
      return res.status(400).json({
        success: false,
        message: `${existingRequest.type} request does not contain a packageName.`,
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
        } else if (isWebsiteReq && existingRequest.packageName) {
          const mainDomain = resolveMainDomainSafe(existingRequest.packageName);
          if (mainDomain) {
            await tx.websiteRule.upsert({
              where: {
                childDeviceId_domain: {
                  childDeviceId: childDevice.id,
                  domain: mainDomain,
                },
              },
              update: {
                ruleType: "ALLOW",
                category: "CUSTOM",
                isActive: true,
                expiresAt:
                  normalizedApprovalType === "TEMPORARY" ? expiresAt : null,
              },
              create: {
                childDeviceId: childDevice.id,
                domain: mainDomain,
                ruleType: "ALLOW",
                category: "CUSTOM",
                isActive: true,
                expiresAt:
                  normalizedApprovalType === "TEMPORARY" ? expiresAt : null,
              },
            });
            await syncBrowsingHistoryForDomain(
              tx,
              childDevice.id,
              mainDomain,
              "ALLOWED",
              "CUSTOM",
            );
          }
        } else if (isUninstallReq && existingRequest.packageName) {
          await tx.childApp.updateMany({
            where: {
              childDeviceId: childDevice.id,
              packageName: existingRequest.packageName,
            },
            data: {
              uninstallUnlockUntil: expiresAt,
            },
          });
        } else if (existingRequest.type === "APP_INSTALL") {
          // Per-app install approval: keep global installMode as APPROVAL_REQUIRED
          // and grant a 10-minute temporary window via PermissionRequest.expiresAt -> installUnlocks.
          updatedDevice = childDevice;
        }
      } else if (status === "REJECTED" && isWebsiteReq && existingRequest.packageName) {
        const mainDomain = resolveMainDomainSafe(existingRequest.packageName);
        if (mainDomain) {
          await tx.websiteRule.upsert({
            where: {
              childDeviceId_domain: {
                childDeviceId: childDevice.id,
                domain: mainDomain,
              },
            },
            update: {
              ruleType: "BLOCK",
              category: "CUSTOM",
              isActive: true,
              expiresAt: null,
            },
            create: {
              childDeviceId: childDevice.id,
              domain: mainDomain,
              ruleType: "BLOCK",
              category: "CUSTOM",
              isActive: true,
              expiresAt: null,
            },
          });

          await syncBrowsingHistoryForDomain(
            tx,
            childDevice.id,
            mainDomain,
            "BLOCKED",
            "CUSTOM",
          );
        }
      } else if (status === "REJECTED" && isUninstallReq && existingRequest.packageName) {
        await tx.childApp.updateMany({
          where: {
            childDeviceId: childDevice.id,
            packageName: existingRequest.packageName,
          },
          data: {
            uninstallUnlockUntil: null,
          },
        });
      } else if (status === "REJECTED" && existingRequest.type === "APP_INSTALL") {
        updatedDevice = await tx.childDevice.update({
          where: { id: childDevice.id },
          data: {
            allowAppInstall: false,
            installUnlockUntil: null,
          },
        });
      }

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
      uninstallUnlockedPackages,
      uninstallUnlocks,
      enrichedApps,
    } = computeEffectiveAppLists(result.latestApps, result.activeRules);

    const activeDeviceState = result.updatedDevice || childDevice;
    const normalizedPkgOrDomain = isWebsiteReq
      ? resolveMainDomainSafe(result.updatedRequest.packageName || "")
      : result.updatedRequest.packageName;

    const isInstallOrUninstall =
      result.updatedRequest.type === "APP_INSTALL" ||
      result.updatedRequest.type === "APP_UNINSTALL";
    if (isInstallOrUninstall) {
      try {
        const ioFast = req.app?.get("io") || getIO();
        const fastApprovalPayload = {
          requestId: result.updatedRequest.id,
          type: result.updatedRequest.type,
          status: result.updatedRequest.status,
          packageName: result.updatedRequest.packageName || null,
          appName: result.updatedRequest.appName || null,
          expiresAtMs: result.updatedRequest.expiresAt
            ? new Date(result.updatedRequest.expiresAt).getTime()
            : 0,
        };
        ioFast.to(`device:${childDevice.id}`).emit("child:install_approval", fastApprovalPayload);
        ioFast.to(`child_${childDevice.hardwareId}`).emit("child:install_approval", fastApprovalPayload);
      } catch (_) {}
    }

    const activeInstallReqs = await prisma.permissionRequest.findMany({
      where: {
        childDeviceId: childDevice.id,
        type: "APP_INSTALL",
        status: "APPROVED",
        expiresAt: { gt: new Date() },
      },
      select: { packageName: true, appName: true, expiresAt: true },
    });
    const installUnlocks = {};
    for (const r of activeInstallReqs) {
      const expMs = r.expiresAt ? new Date(r.expiresAt).getTime() : 0;
      if (!Number.isFinite(expMs) || expMs <= Date.now()) continue;
      if (r.packageName && r.packageName !== "com.android.vending") {
        installUnlocks[r.packageName] = expMs;
      }
      if (r.appName) {
        installUnlocks[String(r.appName).trim().toLowerCase()] = expMs;
      }
    }

    const policyPayload = {
      requestId: result.updatedRequest.id,
      type: "PERMISSION_RESPONSE",
      requestType: result.updatedRequest.type,
      packageName: normalizedPkgOrDomain,
      appName: normalizedPkgOrDomain || result.updatedRequest.appName,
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
      installMode: activeDeviceState.installMode || "BLOCK_ALL",
      uninstallMode: activeDeviceState.uninstallMode || "BLOCK_ALL",
      installUnlockUntil: activeDeviceState.installUnlockUntil || null,
      installUnlockUntilMs: activeDeviceState.installUnlockUntil
        ? new Date(activeDeviceState.installUnlockUntil).getTime()
        : 0,
      ...(result.updatedRequest.type === "APP_INSTALL"
        ? { installRequestStatus: result.updatedRequest.status }
        : {}),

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
      installUnlocks,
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

      if (isWebsiteReq) {
        await broadcastSafeBrowsingPolicy(req, childDevice);
        const webEvent =
          status === "APPROVED"
            ? "WEBSITE_ACCESS_APPROVED"
            : "WEBSITE_ACCESS_REJECTED";
        io.to(`child_${childDevice.hardwareId}`).emit(webEvent, policyPayload);
        io.to(`child:${childDevice.hardwareId}`).emit(webEvent, policyPayload);
        io.to(`safebrowser:${childDevice.hardwareId}`).emit(
          webEvent,
          policyPayload,
        );
      }

      if (isUninstallReq) {
        const uninstallEventName =
          status === "APPROVED"
            ? "APP_UNINSTALL_REQUEST_APPROVED"
            : "APP_UNINSTALL_REQUEST_REJECTED";
        io.to(`device:${childDevice.id}`).emit(
          uninstallEventName,
          policyPayload,
        );
        io.to(`child_${childDevice.hardwareId}`).emit(
          uninstallEventName,
          policyPayload,
        );
      }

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
          packageName: normalizedPkgOrDomain,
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
          ? isWebsiteReq
            ? `${normalizedPkgOrDomain} blocked on main domain.`
            : isUninstallReq
              ? "Uninstall request rejected. Uninstall protection remains active."
              : "Request rejected. Block policy remains active."
          : isWebsiteReq
            ? `${normalizedPkgOrDomain} allowed on main domain.`
            : isUninstallReq
              ? `Uninstall approved for ${resolvedDurationMinutes} minutes for ${result.updatedRequest.appName ||
              result.updatedRequest.packageName
              }.`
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

// @desc    Child native receiver reports verified package uninstallation completion
// @route   POST /api/device/uninstall-complete
export const reportUninstallCompleted = async (req, res, next) => {
  try {
    const {
      childDeviceId,
      hardwareId,
      packageName,
      verifiedRemoved = true,
    } = req.body;

    if ((!childDeviceId && !hardwareId) || !packageName) {
      return res.status(400).json({
        success: false,
        message: "packageName and childDeviceId/hardwareId are required.",
      });
    }

    if (!verifiedRemoved) {
      return res.status(400).json({
        success: false,
        message: "Package removal must be verified by Android PackageManager.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: childDeviceId ? { id: childDeviceId } : { hardwareId },
      select: {
        id: true,
        hardwareId: true,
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

    const now = new Date();
    let completedRequest = null;

    await prisma.$transaction(async (tx) => {
      await tx.childApp.updateMany({
        where: {
          childDeviceId: childDevice.id,
          packageName,
        },
        data: {
          isInstalled: false,
          uninstalledAt: now,
          uninstallUnlockUntil: null,
          temporaryUnlockUntil: null,
        },
      });

      const matchingReq = await tx.permissionRequest.findFirst({
        where: {
          childDeviceId: childDevice.id,
          type: "APP_UNINSTALL",
          packageName,
          status: { in: ["APPROVED", "PENDING"] },
        },
        orderBy: { createdAt: "desc" },
      });

      if (matchingReq) {
        completedRequest = await tx.permissionRequest.update({
          where: { id: matchingReq.id },
          data: {
            status: "COMPLETED",
            respondedAt: matchingReq.respondedAt || now,
          },
        });
      }
    });

    try {
      const io = req.app?.get("io") || getIO();
      const completionPayload = {
        deviceId: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
        packageName,
        request: completedRequest,
        completedAt: now.toISOString(),
      };

      io.to(`parent:${childDevice.parentId}`).emit(
        "APP_UNINSTALL_COMPLETED",
        completionPayload,
      );
      io.to(`parent_${childDevice.parentId}`).emit(
        "APP_UNINSTALL_COMPLETED",
        completionPayload,
      );
      io.to(`device:${childDevice.id}`).emit(
        "APP_UNINSTALL_COMPLETED",
        completionPayload,
      );
      io.to(`child_${childDevice.hardwareId}`).emit(
        "APP_UNINSTALL_COMPLETED",
        completionPayload,
      );

      if (completedRequest) {
        io.to(`parent:${childDevice.parentId}`).emit(
          "parent:permission_request_updated",
          {
            request: completedRequest,
            deviceId: childDevice.id,
          },
        );
        io.to(`parent_${childDevice.parentId}`).emit(
          "parent:permission_request_updated",
          {
            request: completedRequest,
            deviceId: childDevice.id,
          },
        );
      }

      await broadcastUpdatedDevicePolicies(
        io,
        childDevice.id,
        childDevice.parentId,
        childDevice.hardwareId,
        {
          type: "APP_UNINSTALL_COMPLETED",
          packageName,
        },
      );
    } catch (err) {
      console.warn("[SOCKET WARN] reportUninstallCompleted:", err.message);
    }

    return res.status(200).json({
      success: true,
      message: "Application uninstallation confirmed and marked COMPLETED.",
      request: completedRequest,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get pending and historical permission requests for a child device (or by hardwareId for Child history)
// @route   GET /api/device/permission-requests/:childDeviceId
export const getPermissionRequests = async (req, res, next) => {
  try {
    await expireTemporaryAppUnlocks();

    const { childDeviceId } = req.params;
    const { status, type } = req.query;

    const parentId =
      req.user?.id || req.parent?.id || req.userId || req.parentId;

    if (!childDeviceId) {
      return res.status(400).json({
        success: false,
        message: "childDeviceId parameter is required.",
      });
    }

    const childDevice = await prisma.childDevice.findFirst({
      where: {
        OR: [{ id: childDeviceId }, { hardwareId: childDeviceId }],
      },
      select: {
        id: true,
        hardwareId: true,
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

    if (parentId && childDevice.parentId !== parentId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to this child device's requests.",
      });
    }

    const normalizedStatus = status ? String(status).toUpperCase() : null;
    const normalizedType = type ? String(type).toUpperCase() : null;

    const whereClause = {
      childDeviceId: childDevice.id,
      ...(normalizedStatus ? { status: normalizedStatus } : {}),
      ...(normalizedType ? { type: normalizedType } : {}),
    };

    const requests = await prisma.permissionRequest.findMany({
      where: whereClause,
      orderBy: {
        createdAt: "desc",
      },
    });

    const pkgList = [
      ...new Set(requests.map((r) => r.packageName).filter(Boolean)),
    ];
    let iconMap = new Map();
    if (pkgList.length > 0) {
      const appIcons = await prisma.childApp.findMany({
        where: {
          childDeviceId: childDevice.id,
          packageName: { in: pkgList },
        },
        select: {
          packageName: true,
          appIconUrl: true,
        },
      });
      iconMap = new Map(appIcons.map((a) => [a.packageName, a.appIconUrl]));
    }

    const enrichedRequests = requests.map((r) => ({
      ...r,
      appIconUrl:
        (r.packageName ? iconMap.get(r.packageName) : null) ||
        (r.packageName ? PLAY_STORE_META_CACHE.get(r.packageName)?.data?.iconUrl : null) ||
        null,
    }));

    const pending = enrichedRequests.filter(
      (request) => request.status === "PENDING",
    );
    const history = enrichedRequests.filter(
      (request) => request.status !== "PENDING",
    );

    return res.status(200).json({
      success: true,
      total: enrichedRequests.length,
      pendingCount: pending.length,
      pending,
      history,
      requests: enrichedRequests,
    });
  } catch (error) {
    next(error);
  }
};