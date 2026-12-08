import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";
import { clearAllLiveData, clearDeviceLiveData } from "../utils/live-store.util.js";
import { clearAllPolicyCaches, invalidateDevicePolicyCache } from "../config/redis.js";
import parentAuthRouter from "./parent-auth.route.js";
import deviceRouter from "./device.route.js";
import bindingRouter from "./binding.route.js";
import childAppRouter from "./child-app.route.js";
import parentDashboardRouter from "./parent-dashboard.route.js";
import appManagementRouter from "./app-management.routes.js";
import safeBrowsingRouter from "./safe-browsing.routes.js";
import remoteMediaRouter from "./remote-media.routes.js";
import contentSafetyRouter from "./content-safety.routes.js";
import chatRouter from "./chat.routes.js";

const router = express.Router();

// ==========================================
// API HEALTH CHECK
// ==========================================
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Parental Control API is running",
    timestamp: new Date().toISOString(),
  });
});

router.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    status: "OK",
    timestamp: new Date().toISOString(),
  });
});

// ==========================================
// PARENT AUTHENTICATION (Single active session + device role check)
// ==========================================
router.use("/parent-auth", parentAuthRouter);

// ==========================================
// DEVICE ROLE CHECK (Parent vs Child hardware lock)
// ==========================================
router.use("/device", deviceRouter);

// ==========================================
// DEVICE BINDING (9-Digit Code)
// ==========================================
router.use("/binding", bindingRouter);

// ==========================================
// PARENT DASHBOARD
// ==========================================
router.use("/parent/dashboard", parentDashboardRouter);

// ==========================================
// CHILD INSTALLED & UNINSTALLED APPS
// ==========================================
router.use("/child-apps", childAppRouter);

// ==========================================
// APP MANAGEMENT & LIMIT RULES
// ==========================================
router.use("/app-management", appManagementRouter);

// ==========================================
// SAFE BROWSING, WEBSITE RESTRICTIONS & POWERDNS
// ==========================================
router.use("/safe-browsing", safeBrowsingRouter);

// ==========================================
// REMOTE CAMERA, SCREEN MIRRORING & TELEMETRY
// ==========================================
router.use("/remote-media", remoteMediaRouter);

// ==========================================
// CONTENT SAFETY (NOTIFICATIONS, CALLS & SMS)
// ==========================================
router.use("/content-safety", contentSafetyRouter);

// ==========================================
// PARENT <-> CHILD CHAT & REPLY CONTROLS
// ==========================================
router.use("/chat", chatRouter);

// ==========================================
// ALL PARENTS WITH THEIR CHILD DEVICES
// ==========================================
router.get("/parents-with-children", async (req, res) => {
  try {
    const parents = await prisma.parent.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        name: true,
        googleId: true,
        authProvider: true,
        activeSessionId: true,
        activeDeviceId: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        devices: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            hardwareId: true,
            deviceName: true,
            deviceModel: true,
            osVersion: true,
            isActive: true,
            isBound: true,
            boundAt: true,
            isLocked: true,
            isInternetBlocked: true,
            preventGalleryDelete: true,
            permissionsGranted: true,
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
            updatedAt: true,
          },
        },
      },
    });

    return res.status(200).json({
      success: true,
      count: parents.length,
      data: parents,
    });
  } catch (error) {
    console.error("Error fetching parents and children:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch parents and child devices",
      error: error.message,
    });
  }
});

router.get("/ggg", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Parental Control API is running",
    status: "OK",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// ==========================================
// ADMIN DASHBOARD AUTH & MANAGEMENT ROUTES
// ==========================================

const getJwtSecret = () => process.env.JWT_SECRET || "parental-control-admin-secret";

const signAdminToken = (admin) =>
  jwt.sign(
    {
      id: admin.id,
      email: admin.email,
      role: admin.role,
      type: "ADMIN",
    },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" },
  );

const sanitizeAdmin = (admin) => {
  if (!admin) return null;
  const { password: _password, ...safe } = admin;
  return safe;
};

const parsePagination = (query) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 12));
  return { page, limit, skip: (page - 1) * limit };
};

const logAdminAction = async (adminId, action, targetType, targetId, details, req) => {
  try {
    if (!adminId) return;
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action,
        targetType: targetType || null,
        targetId: targetId || null,
        details: details || undefined,
        ipAddress: req?.ip || req?.headers?.["x-forwarded-for"] || null,
      },
    });
  } catch (err) {
    console.error("Failed to write admin audit log:", err.message);
  }
};

const requireAdminAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Admin authentication required.",
      });
    }

    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, getJwtSecret());

    if (decoded.type !== "ADMIN" || !decoded.id) {
      return res.status(401).json({
        success: false,
        message: "Invalid admin token.",
      });
    }

    const admin = await prisma.admin.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        avatarUrl: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    if (!admin || !admin.isActive) {
      return res.status(401).json({
        success: false,
        message: "Admin account is inactive or does not exist.",
      });
    }

    req.admin = admin;
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message:
        error.name === "TokenExpiredError"
          ? "Admin session expired. Please sign in again."
          : "Invalid or expired admin token.",
    });
  }
};

// POST /api/admin/auth/register
router.post("/admin/auth/register", async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: "Name, email, and password are required.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    const existing = await prisma.admin.findUnique({ where: { email } });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: "An admin account with this email already exists.",
      });
    }

    const adminCount = await prisma.admin.count();
    const hashedPassword = await bcrypt.hash(password, 10);

    const admin = await prisma.admin.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: adminCount === 0 ? "SUPER_ADMIN" : "ADMIN",
        lastLoginAt: new Date(),
      },
    });

    await logAdminAction(
      admin.id,
      "ADMIN_REGISTERED",
      "ADMIN",
      admin.id,
      { email: admin.email, role: admin.role },
      req,
    );

    const token = signAdminToken(admin);
    return res.status(201).json({
      success: true,
      message: "Admin account created successfully.",
      data: {
        token,
        admin: sanitizeAdmin(admin),
      },
    });
  } catch (error) {
    console.error("Admin register error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create admin account.",
      error: error.message,
    });
  }
});

// POST /api/admin/auth/login
router.post("/admin/auth/login", async (req, res) => {
  try {
    const email =
      typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
    }

    const admin = await prisma.admin.findUnique({ where: { email } });
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    if (!admin.isActive) {
      return res.status(403).json({
        success: false,
        message: "This admin account has been deactivated.",
      });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    const updatedAdmin = await prisma.admin.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });

    await logAdminAction(
      admin.id,
      "ADMIN_LOGIN",
      "ADMIN",
      admin.id,
      { email: admin.email },
      req,
    );

    const token = signAdminToken(updatedAdmin);
    return res.status(200).json({
      success: true,
      message: "Signed in successfully.",
      data: {
        token,
        admin: sanitizeAdmin(updatedAdmin),
      },
    });
  } catch (error) {
    console.error("Admin login error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to sign in.",
      error: error.message,
    });
  }
});

// GET /api/admin/auth/me
router.get("/admin/auth/me", requireAdminAuth, async (req, res) => {
  return res.status(200).json({
    success: true,
    data: req.admin,
  });
});

// PATCH /api/admin/auth/profile
router.patch("/admin/auth/profile", requireAdminAuth, async (req, res) => {
  try {
    const { name, avatarUrl, currentPassword, newPassword } = req.body || {};
    const updateData = {};

    if (typeof name === "string" && name.trim()) {
      updateData.name = name.trim();
    }
    if (typeof avatarUrl === "string") {
      updateData.avatarUrl = avatarUrl.trim() || null;
    }

    if (newPassword) {
      if (typeof newPassword !== "string" || newPassword.length < 8) {
        return res.status(400).json({
          success: false,
          message: "New password must be at least 8 characters long.",
        });
      }
      const existing = await prisma.admin.findUnique({ where: { id: req.admin.id } });
      const valid = await bcrypt.compare(currentPassword || "", existing.password);
      if (!valid) {
        return res.status(400).json({
          success: false,
          message: "Current password is incorrect.",
        });
      }
      updateData.password = await bcrypt.hash(newPassword, 10);
    }

    const updated = await prisma.admin.update({
      where: { id: req.admin.id },
      data: updateData,
    });

    await logAdminAction(
      req.admin.id,
      "ADMIN_PROFILE_UPDATED",
      "ADMIN",
      req.admin.id,
      { fields: Object.keys(updateData).filter((k) => k !== "password") },
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Profile updated.",
      data: sanitizeAdmin(updated),
    });
  } catch (error) {
    console.error("Admin profile update error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update profile.",
      error: error.message,
    });
  }
});

// GET /api/admin/overview
router.get("/admin/overview", requireAdminAuth, async (req, res) => {
  try {
    const dbStart = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - dbStart;

    const [
      totalParents,
      totalDevices,
      boundDevices,
      activeDevices,
      lockedDevices,
      internetBlockedDevices,
      deviceOwnerCount,
      pendingRequests,
      totalApps,
      blockedWebsites,
      browsingBlockedCount,
      activeRemoteSessions,
      totalAdmins,
      recentParents,
      recentDevices,
      recentPermissionRequests,
      recentAuditLogs,
    ] = await Promise.all([
      prisma.parent.count(),
      prisma.childDevice.count(),
      prisma.childDevice.count({ where: { isBound: true } }),
      prisma.childDevice.count({ where: { isActive: true } }),
      prisma.childDevice.count({ where: { isLocked: true } }),
      prisma.childDevice.count({ where: { isInternetBlocked: true } }),
      prisma.childDevice.count({ where: { isDeviceOwner: true } }),
      prisma.permissionRequest.count({ where: { status: "PENDING" } }),
      prisma.childApp.count({ where: { isInstalled: true } }),
      prisma.websiteRule.count({ where: { ruleType: "BLOCK", isActive: true } }),
      prisma.browsingHistory.count({ where: { action: "BLOCKED" } }),
      prisma.remoteMediaSession.count({ where: { status: { in: ["REQUESTED", "ACTIVE"] } } }),
      prisma.admin.count(),
      prisma.parent.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          email: true,
          authProvider: true,
          lastLoginAt: true,
          createdAt: true,
          devices: {
            orderBy: { updatedAt: "desc" },
            select: {
              id: true,
              deviceName: true,
              deviceModel: true,
              osVersion: true,
              isActive: true,
              isBound: true,
              isLocked: true,
              isInternetBlocked: true,
              isDeviceOwner: true,
              batteryLevel: true,
              isCharging: true,
              networkType: true,
              lastSyncedAt: true,
            },
          },
          _count: { select: { devices: true } },
        },
      }),
      prisma.childDevice.findMany({
        take: 6,
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          deviceName: true,
          deviceModel: true,
          osVersion: true,
          isActive: true,
          isBound: true,
          isLocked: true,
          isInternetBlocked: true,
          isDeviceOwner: true,
          batteryLevel: true,
          isCharging: true,
          networkType: true,
          lastSyncedAt: true,
          parent: { select: { id: true, name: true, email: true } },
        },
      }),
      prisma.permissionRequest.findMany({
        take: 6,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          type: true,
          appName: true,
          packageName: true,
          status: true,
          createdAt: true,
          childDevice: {
            select: {
              id: true,
              deviceName: true,
              parent: { select: { email: true, name: true } },
            },
          },
        },
      }),
      prisma.adminAuditLog.findMany({
        take: 8,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          details: true,
          createdAt: true,
          admin: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        counts: {
          totalParents,
          totalDevices,
          boundDevices,
          activeDevices,
          lockedDevices,
          internetBlockedDevices,
          deviceOwnerCount,
          pendingRequests,
          totalApps,
          blockedWebsites,
          browsingBlockedCount,
          activeRemoteSessions,
          totalAdmins,
        },
        recentParents,
        recentDevices,
        recentPermissionRequests,
        recentAuditLogs,
        system: {
          status: "OK",
          dbLatencyMs,
          uptimeSeconds: Math.round(process.uptime()),
          nodeVersion: process.version,
          timestamp: new Date().toISOString(),
        },
      },
    });
  } catch (error) {
    console.error("Admin overview error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load admin overview.",
      error: error.message,
    });
  }
});

// GET /api/admin/parents
router.get("/admin/parents", requireAdminAuth, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const provider = typeof req.query.provider === "string" ? req.query.provider.trim() : "";

    const where = {};
    if (search) {
      where.OR = [
        { email: { contains: search, mode: "insensitive" } },
        { name: { contains: search, mode: "insensitive" } },
      ];
    }
    if (provider && provider !== "ALL") {
      where.authProvider = provider;
    }

    const [total, parents] = await Promise.all([
      prisma.parent.count({ where }),
      prisma.parent.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          name: true,
          authProvider: true,
          activeDeviceId: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { devices: true } },
          devices: {
            select: {
              id: true,
              deviceName: true,
              deviceModel: true,
              isBound: true,
              isLocked: true,
              isInternetBlocked: true,
              batteryLevel: true,
              lastSyncedAt: true,
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: parents,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Admin parents list error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load parents.",
      error: error.message,
    });
  }
});

const emitChildUnboundEvents = (req, { childDeviceId, hardwareId, parentId }) => {
  clearDeviceLiveData(childDeviceId);
  invalidateDevicePolicyCache(childDeviceId, hardwareId).catch(() => { });

  try {
    const io = req.app.get("io") || getIO();
    if (!io) return;

    const payload = {
      childDeviceId,
      deviceId: childDeviceId,
      hardwareId,
      parentId,
      action: "UNBOUND",
      redirectTo: "PAIRING_CODE_SCREEN",
      safeBrowserAction: "FORCE_LOGOUT",
      safeBrowserMessage: "install child and bind you parent",
    };

    io.to(`device:${childDeviceId}`).emit("child:unbound", payload);
    io.to(`child_${hardwareId}`).emit("child:unbound", payload);
    io.to(`device:${childDeviceId}`).emit("safebrowser:force_logout", payload);
    io.to(`child_${hardwareId}`).emit("safebrowser:force_logout", payload);

    if (parentId) {
      io.to(`parent:${parentId}`).emit("parent:device_unbound", {
        deviceId: childDeviceId,
        hardwareId,
      });
      io.to(`parent_${parentId}`).emit("parent:device_unbound", {
        deviceId: childDeviceId,
        hardwareId,
      });
      io.to(`parent:${parentId}`).emit("parent:child_unbound", payload);
      io.to(`parent_${parentId}`).emit("parent:child_unbound", payload);
    }
  } catch (err) {
    console.warn("Socket emit on unbind failed:", err.message);
  }
};

const emitParentSessionRevoked = (req, parentIds = [], reason = "ACCOUNT_DELETED_BY_ADMIN") => {
  try {
    const io = req.app.get("io") || getIO();
    if (!io) return;
    for (const parentId of parentIds) {
      if (!parentId) continue;
      const revokePayload = { parentId, reason };
      io.to(`parent:${parentId}`).emit("parent:session_revoked", revokePayload);
      io.to(`parent_${parentId}`).emit("parent:session_revoked", revokePayload);
    }
  } catch (err) {
    console.warn("Socket emit on parent revoke failed:", err.message);
  }
};

const deleteChildDeviceById = async (req, deviceId, auditAction = "DEVICE_UNBOUND") => {
  const childDevice = await prisma.childDevice.findUnique({
    where: { id: deviceId },
    select: { id: true, hardwareId: true, deviceName: true, parentId: true },
  });

  if (!childDevice) return null;

  await prisma.$transaction(async (tx) => {
    await tx.childDevice.delete({ where: { id: deviceId } });
    await tx.deviceRegistry.deleteMany({
      where: {
        hardwareId: childDevice.hardwareId,
        role: "CHILD",
      },
    });
  });

  emitChildUnboundEvents(req, {
    childDeviceId: childDevice.id,
    hardwareId: childDevice.hardwareId,
    parentId: childDevice.parentId,
  });

  await logAdminAction(
    req.admin.id,
    auditAction,
    "CHILD_DEVICE",
    deviceId,
    { deviceName: childDevice.deviceName, hardwareId: childDevice.hardwareId },
    req,
  );

  return childDevice;
};

// DELETE /api/admin/parents/:parentId
router.delete("/admin/parents/:parentId", requireAdminAuth, async (req, res) => {
  try {
    const { parentId } = req.params;
    const parent = await prisma.parent.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        email: true,
        name: true,
        activeDeviceId: true,
        devices: {
          select: { id: true, hardwareId: true, deviceName: true },
        },
      },
    });

    if (!parent) {
      return res.status(404).json({
        success: false,
        message: "Parent account not found.",
      });
    }

    const childHardwareIds = parent.devices
      .map((d) => d.hardwareId)
      .filter(Boolean);

    await prisma.$transaction(async (tx) => {
      await tx.parent.delete({ where: { id: parentId } });

      if (childHardwareIds.length > 0) {
        await tx.deviceRegistry.deleteMany({
          where: {
            hardwareId: { in: childHardwareIds },
            role: "CHILD",
          },
        });
      }

      if (parent.activeDeviceId) {
        const otherParentUsingDevice = await tx.parent.findFirst({
          where: { activeDeviceId: parent.activeDeviceId },
          select: { id: true },
        });
        if (!otherParentUsingDevice) {
          await tx.deviceRegistry.deleteMany({
            where: {
              hardwareId: parent.activeDeviceId,
              role: "PARENT",
            },
          });
        }
      }

      const remainingParents = await tx.parent.count();
      if (remainingParents === 0) {
        await tx.deviceRegistry.deleteMany({ where: { role: "PARENT" } });
      }
    });

    for (const child of parent.devices) {
      emitChildUnboundEvents(req, {
        childDeviceId: child.id,
        hardwareId: child.hardwareId,
        parentId,
      });
    }

    try {
      const io = req.app.get("io") || getIO();
      if (io) {
        const revokePayload = { parentId, reason: "ACCOUNT_DELETED_BY_ADMIN" };
        io.to(`parent:${parentId}`).emit("parent:session_revoked", revokePayload);
        io.to(`parent_${parentId}`).emit("parent:session_revoked", revokePayload);
      }
    } catch (err) {
      console.warn("Socket emit on parent revoke failed:", err.message);
    }

    await logAdminAction(
      req.admin.id,
      "PARENT_DELETED",
      "PARENT",
      parentId,
      {
        email: parent.email,
        name: parent.name,
        unboundChildrenCount: parent.devices.length,
        clearedParentHardwareId: parent.activeDeviceId || null,
      },
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Parent account deleted; child devices, SafeBrowser sessions, and hardware locks unbound.",
    });
  } catch (error) {
    console.error("Admin delete parent error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete parent account.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/parents
router.delete("/admin/parents", requireAdminAuth, async (req, res) => {
  try {
    const [parents, childDevices] = await Promise.all([
      prisma.parent.findMany({ select: { id: true } }),
      prisma.childDevice.findMany({
        select: { id: true, hardwareId: true, parentId: true },
      }),
    ]);

    const result = await prisma.$transaction(async (tx) => {
      const deletedParents = await tx.parent.deleteMany({});
      const deletedLocks = await tx.deviceRegistry.deleteMany({});
      return {
        parentsCount: deletedParents.count,
        locksCount: deletedLocks.count,
      };
    });

    for (const child of childDevices) {
      emitChildUnboundEvents(req, {
        childDeviceId: child.id,
        hardwareId: child.hardwareId,
        parentId: child.parentId,
      });
    }
    emitParentSessionRevoked(
      req,
      parents.map((p) => p.id),
      "ALL_PARENTS_DELETED_BY_ADMIN",
    );
    clearAllLiveData();
    await clearAllPolicyCaches();

    await logAdminAction(
      req.admin.id,
      "ALL_PARENTS_DELETED",
      "PARENT",
      null,
      {
        deletedParentsCount: result.parentsCount,
        deletedDevicesCount: childDevices.length,
        clearedLocksCount: result.locksCount,
      },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Deleted ${result.parentsCount} parent account(s), ${childDevices.length} child device(s), and ${result.locksCount} hardware lock(s).`,
      data: result,
    });
  } catch (error) {
    console.error("Admin delete all parents error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete all parent accounts.",
      error: error.message,
    });
  }
});

// GET /api/admin/devices
router.get("/admin/devices", requireAdminAuth, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "ALL";

    const where = {};
    if (search) {
      where.OR = [
        { deviceName: { contains: search, mode: "insensitive" } },
        { deviceModel: { contains: search, mode: "insensitive" } },
        { hardwareId: { contains: search, mode: "insensitive" } },
        { parent: { email: { contains: search, mode: "insensitive" } } },
        { parent: { name: { contains: search, mode: "insensitive" } } },
      ];
    }

    if (status === "BOUND") where.isBound = true;
    else if (status === "UNBOUND") where.isBound = false;
    else if (status === "LOCKED") where.isLocked = true;
    else if (status === "INTERNET_BLOCKED") where.isInternetBlocked = true;
    else if (status === "ACTIVE") where.isActive = true;

    const [total, devices] = await Promise.all([
      prisma.childDevice.count({ where }),
      prisma.childDevice.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          hardwareId: true,
          deviceName: true,
          deviceModel: true,
          osVersion: true,
          isActive: true,
          isBound: true,
          boundAt: true,
          isLocked: true,
          isInternetBlocked: true,
          preventGalleryDelete: true,
          permissionsGranted: true,
          installMode: true,
          uninstallMode: true,
          isDeviceOwner: true,
          batteryLevel: true,
          isCharging: true,
          networkType: true,
          lastLatitude: true,
          lastLongitude: true,
          lastSyncedAt: true,
          createdAt: true,
          parent: { select: { id: true, name: true, email: true } },
          _count: {
            select: {
              apps: true,
              permissionRequests: true,
              browsingHistory: true,
              websiteRules: true,
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: devices,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Admin devices list error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load child devices.",
      error: error.message,
    });
  }
});

// GET /api/admin/devices/:deviceId
router.get("/admin/devices/:deviceId", requireAdminAuth, async (req, res) => {
  try {
    const { deviceId } = req.params;
    const device = await prisma.childDevice.findUnique({
      where: { id: deviceId },
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        deviceModel: true,
        osVersion: true,
        isActive: true,
        isBound: true,
        boundAt: true,
        isLocked: true,
        isInternetBlocked: true,
        preventGalleryDelete: true,
        permissionsGranted: true,
        allowAppInstall: true,
        allowUninstall: true,
        installMode: true,
        uninstallMode: true,
        isDeviceOwner: true,
        batteryLevel: true,
        isCharging: true,
        networkType: true,
        lastLatitude: true,
        lastLongitude: true,
        lastSyncedAt: true,
        createdAt: true,
        updatedAt: true,
        parent: {
          select: { id: true, name: true, email: true, authProvider: true, lastLoginAt: true },
        },
        safeBrowsingConfig: true,
        apps: {
          take: 30,
          orderBy: [{ isBlocked: "desc" }, { appName: "asc" }],
          select: {
            id: true,
            packageName: true,
            appName: true,
            isSystemApp: true,
            isInstalled: true,
            isBlocked: true,
            isAlwaysAllowed: true,
          },
        },
        websiteRules: {
          take: 20,
          orderBy: { createdAt: "desc" },
        },
        permissionRequests: {
          take: 15,
          orderBy: { createdAt: "desc" },
        },
        browsingHistory: {
          take: 20,
          orderBy: { visitedAt: "desc" },
        },
        geofencePlaces: {
          take: 10,
          orderBy: { createdAt: "desc" },
        },
        _count: {
          select: {
            apps: true,
            notificationLogs: true,
            callLogs: true,
            smsLogs: true,
            galleryPhotos: true,
          },
        },
      },
    });

    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    return res.status(200).json({
      success: true,
      data: device,
    });
  } catch (error) {
    console.error("Admin device detail error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load device details.",
      error: error.message,
    });
  }
});

// PATCH /api/admin/devices/:deviceId/controls
router.patch("/admin/devices/:deviceId/controls", requireAdminAuth, async (req, res) => {
  try {
    const { deviceId } = req.params;
    const allowedBooleans = [
      "isLocked",
      "isInternetBlocked",
      "isActive",
      "preventGalleryDelete",
    ];
    const allowedModes = ["ALLOW_ALL", "APPROVAL_REQUIRED", "BLOCK_ALL"];

    const updateData = {};
    for (const key of allowedBooleans) {
      if (typeof req.body?.[key] === "boolean") {
        updateData[key] = req.body[key];
      }
    }
    if (allowedModes.includes(req.body?.installMode)) {
      updateData.installMode = req.body.installMode;
    }
    if (allowedModes.includes(req.body?.uninstallMode)) {
      updateData.uninstallMode = req.body.uninstallMode;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid control fields provided.",
      });
    }

    const updated = await prisma.childDevice.update({
      where: { id: deviceId },
      data: updateData,
      select: {
        id: true,
        hardwareId: true,
        deviceName: true,
        isActive: true,
        isLocked: true,
        isInternetBlocked: true,
        preventGalleryDelete: true,
        installMode: true,
        uninstallMode: true,
      },
    });

    const io = req.app.get("io") || getIO();
    if (io) {
      io.to(`device:${deviceId}`).emit("device_policy_updated", updated);
      io.to(`child_${updated.hardwareId}`).emit("device_policy_updated", updated);
    }

    await logAdminAction(
      req.admin.id,
      "DEVICE_CONTROLS_UPDATED",
      "CHILD_DEVICE",
      deviceId,
      updateData,
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Device controls updated.",
      data: updated,
    });
  } catch (error) {
    console.error("Admin update device controls error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update device controls.",
      error: error.message,
    });
  }
});

// POST /api/admin/devices/:deviceId/unbind
router.post("/admin/devices/:deviceId/unbind", requireAdminAuth, async (req, res) => {
  try {
    const { deviceId } = req.params;
    const childDevice = await deleteChildDeviceById(req, deviceId, "DEVICE_UNBOUND");

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Device and SafeBrowser unbound successfully.",
      data: { id: childDevice.id, deviceName: childDevice.deviceName, isBound: false },
    });
  } catch (error) {
    console.error("Admin unbind device error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to unbind device.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/devices/:deviceId
router.delete("/admin/devices/:deviceId", requireAdminAuth, async (req, res) => {
  try {
    const { deviceId } = req.params;
    const childDevice = await deleteChildDeviceById(req, deviceId, "DEVICE_DELETED");

    if (!childDevice) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: `Removed child device "${childDevice.deviceName}" and cleared its hardware lock.`,
    });
  } catch (error) {
    console.error("Admin delete device error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete child device.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/devices
router.delete("/admin/devices", requireAdminAuth, async (req, res) => {
  try {
    const childDevices = await prisma.childDevice.findMany({
      select: { id: true, hardwareId: true, parentId: true },
    });

    const result = await prisma.$transaction(async (tx) => {
      const deletedDevices = await tx.childDevice.deleteMany({});
      const deletedChildLocks = await tx.deviceRegistry.deleteMany({
        where: { role: "CHILD" },
      });
      return {
        devicesCount: deletedDevices.count,
        locksCount: deletedChildLocks.count,
      };
    });

    for (const child of childDevices) {
      emitChildUnboundEvents(req, {
        childDeviceId: child.id,
        hardwareId: child.hardwareId,
        parentId: child.parentId,
      });
    }
    clearAllLiveData();
    await clearAllPolicyCaches();

    await logAdminAction(
      req.admin.id,
      "ALL_DEVICES_DELETED",
      "CHILD_DEVICE",
      null,
      {
        deletedDevicesCount: result.devicesCount,
        clearedChildLocksCount: result.locksCount,
      },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Removed ${result.devicesCount} child device(s) and ${result.locksCount} child hardware lock(s).`,
      data: result,
    });
  } catch (error) {
    console.error("Admin delete all devices error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete all child devices.",
      error: error.message,
    });
  }
});

// GET /api/admin/device-registry
router.get("/admin/device-registry", requireAdminAuth, async (req, res) => {
  try {
    const records = await prisma.deviceRegistry.findMany({
      orderBy: { updatedAt: "desc" },
    });
    return res.status(200).json({
      success: true,
      data: records,
    });
  } catch (error) {
    console.error("Admin device registry error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load device registry.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/device-registry
router.delete("/admin/device-registry", requireAdminAuth, async (req, res) => {
  try {
    const deleted = await prisma.deviceRegistry.deleteMany({});

    await logAdminAction(
      req.admin.id,
      "ALL_DEVICE_REGISTRY_CLEARED",
      "DEVICE_REGISTRY",
      null,
      { clearedCount: deleted.count },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Cleared ${deleted.count} hardware role lock(s).`,
      data: { count: deleted.count },
    });
  } catch (error) {
    console.error("Admin clear all device registry error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clear all hardware locks.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/device-registry/:registryId
router.delete("/admin/device-registry/:registryId", requireAdminAuth, async (req, res) => {
  try {
    const { registryId } = req.params;
    const record = await prisma.deviceRegistry.findUnique({ where: { id: registryId } });
    if (!record) {
      return res.status(404).json({
        success: false,
        message: "Device registry entry not found.",
      });
    }

    await prisma.deviceRegistry.delete({ where: { id: registryId } });

    await logAdminAction(
      req.admin.id,
      "DEVICE_REGISTRY_CLEARED",
      "DEVICE_REGISTRY",
      registryId,
      { hardwareId: record.hardwareId, role: record.role },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Cleared ${record.role} hardware lock for ${record.hardwareId}.`,
    });
  } catch (error) {
    console.error("Admin clear device registry error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clear device registry lock.",
      error: error.message,
    });
  }
});

// GET /api/admin/requests
router.get("/admin/requests", requireAdminAuth, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "ALL";
    const type = typeof req.query.type === "string" ? req.query.type.trim() : "ALL";

    const where = {};
    if (status && status !== "ALL") where.status = status;
    if (type && type !== "ALL") where.type = type;

    const [total, requests] = await Promise.all([
      prisma.permissionRequest.count({ where }),
      prisma.permissionRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          type: true,
          packageName: true,
          appName: true,
          reason: true,
          status: true,
          approvalType: true,
          approvedDurationMinutes: true,
          parentNote: true,
          respondedAt: true,
          createdAt: true,
          childDevice: {
            select: {
              id: true,
              deviceName: true,
              parent: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: requests,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Admin requests error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load permission requests.",
      error: error.message,
    });
  }
});

// PATCH /api/admin/requests/:requestId
router.patch("/admin/requests/:requestId", requireAdminAuth, async (req, res) => {
  try {
    const { requestId } = req.params;
    const { status, parentNote } = req.body || {};

    if (!["APPROVED", "REJECTED"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be APPROVED or REJECTED.",
      });
    }

    const updated = await prisma.permissionRequest.update({
      where: { id: requestId },
      data: {
        status,
        parentNote: typeof parentNote === "string" ? parentNote.trim() : undefined,
        respondedAt: new Date(),
      },
    });

    await logAdminAction(
      req.admin.id,
      "PERMISSION_REQUEST_MODERATED",
      "PERMISSION_REQUEST",
      requestId,
      { status },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Request marked as ${status}.`,
      data: updated,
    });
  } catch (error) {
    console.error("Admin moderate request error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update request.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/requests/:requestId
router.delete("/admin/requests/:requestId", requireAdminAuth, async (req, res) => {
  try {
    const { requestId } = req.params;
    const existing = await prisma.permissionRequest.findUnique({ where: { id: requestId } });
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Permission request not found.",
      });
    }

    await prisma.permissionRequest.delete({ where: { id: requestId } });

    await logAdminAction(
      req.admin.id,
      "PERMISSION_REQUEST_DELETED",
      "PERMISSION_REQUEST",
      requestId,
      { type: existing.type, status: existing.status, packageName: existing.packageName },
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Permission request deleted.",
    });
  } catch (error) {
    console.error("Admin delete request error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete permission request.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/requests
router.delete("/admin/requests", requireAdminAuth, async (req, res) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "ALL";
    const where = status && status !== "ALL" ? { status } : {};

    const deleted = await prisma.permissionRequest.deleteMany({ where });

    await logAdminAction(
      req.admin.id,
      "PERMISSION_REQUESTS_CLEARED",
      "PERMISSION_REQUEST",
      null,
      { status, deletedCount: deleted.count },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Deleted ${deleted.count} permission request(s).`,
      data: { count: deleted.count },
    });
  } catch (error) {
    console.error("Admin clear requests error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clear permission requests.",
      error: error.message,
    });
  }
});

// GET /api/admin/browsing-logs
router.get("/admin/browsing-logs", requireAdminAuth, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const action = typeof req.query.action === "string" ? req.query.action.trim() : "ALL";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where = {};
    if (action && action !== "ALL") where.action = action;
    if (search) {
      where.OR = [
        { domain: { contains: search, mode: "insensitive" } },
        { url: { contains: search, mode: "insensitive" } },
        { title: { contains: search, mode: "insensitive" } },
      ];
    }

    const [total, logs] = await Promise.all([
      prisma.browsingHistory.count({ where }),
      prisma.browsingHistory.findMany({
        where,
        skip,
        take: limit,
        orderBy: { visitedAt: "desc" },
        select: {
          id: true,
          url: true,
          domain: true,
          title: true,
          browserApp: true,
          action: true,
          category: true,
          blockReason: true,
          visitedAt: true,
          childDevice: {
            select: {
              id: true,
              deviceName: true,
              parent: { select: { email: true, name: true } },
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Admin browsing logs error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load browsing logs.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/browsing-logs/:logId
router.delete("/admin/browsing-logs/:logId", requireAdminAuth, async (req, res) => {
  try {
    const { logId } = req.params;
    const existing = await prisma.browsingHistory.findUnique({ where: { id: logId } });
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Browsing log not found.",
      });
    }

    await prisma.browsingHistory.delete({ where: { id: logId } });

    await logAdminAction(
      req.admin.id,
      "BROWSING_LOG_DELETED",
      "BROWSING_HISTORY",
      logId,
      { domain: existing.domain, action: existing.action },
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Browsing log deleted.",
    });
  } catch (error) {
    console.error("Admin delete browsing log error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete browsing log.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/browsing-logs
router.delete("/admin/browsing-logs", requireAdminAuth, async (req, res) => {
  try {
    const action = typeof req.query.action === "string" ? req.query.action.trim() : "ALL";
    const where = action && action !== "ALL" ? { action } : {};

    const deleted = await prisma.browsingHistory.deleteMany({ where });

    await logAdminAction(
      req.admin.id,
      "BROWSING_LOGS_CLEARED",
      "BROWSING_HISTORY",
      null,
      { action, deletedCount: deleted.count },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Deleted ${deleted.count} browsing log(s).`,
      data: { count: deleted.count },
    });
  } catch (error) {
    console.error("Admin clear browsing logs error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clear browsing logs.",
      error: error.message,
    });
  }
});

// Helper: emit policy_updated to Child & Parent rooms when admin modifies Safe Browsing rules
const emitAdminSafeBrowsingPolicyUpdated = (req, childDeviceId, parentId, reason) => {
  try {
    const io = req.app.get("io") || getIO();
    if (!io || !childDeviceId) return;
    const payload = {
      childDeviceId,
      childId: childDeviceId,
      reason,
      updatedAt: new Date().toISOString(),
    };
    io.to(`child:${childDeviceId}`).emit("safe_browsing:policy_updated", payload);
    io.to(`child:${childDeviceId}`).emit("policy_updated", payload);
    if (parentId) {
      io.to(`parent:${parentId}`).emit("safe_browsing:policy_updated", payload);
      io.to(`parent_${parentId}`).emit("safe_browsing:policy_updated", payload);
    }
  } catch (err) {
    console.warn("Socket emit on admin safe-browsing policy update failed:", err.message);
  }
};

// GET /api/admin/safe-browsing/rules
router.get("/admin/safe-browsing/rules", requireAdminAuth, async (req, res) => {
  try {
    const childDeviceId =
      typeof req.query.childDeviceId === "string" ? req.query.childDeviceId.trim() : "";
    const ruleType = typeof req.query.ruleType === "string" ? req.query.ruleType.trim() : "ALL";
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where = {};
    if (childDeviceId) where.childDeviceId = childDeviceId;
    if (ruleType && ruleType !== "ALL") where.ruleType = ruleType;
    if (search) {
      where.OR = [
        { domain: { contains: search, mode: "insensitive" } },
        { category: { contains: search, mode: "insensitive" } },
      ];
    }

    const [rules, devices] = await Promise.all([
      prisma.websiteRule.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: 150,
        select: {
          id: true,
          childDeviceId: true,
          domain: true,
          ruleType: true,
          category: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          childDevice: {
            select: {
              id: true,
              deviceName: true,
              isLocked: true,
              parent: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
      prisma.childDevice.findMany({
        orderBy: { deviceName: "asc" },
        select: {
          id: true,
          deviceName: true,
          isBound: true,
          isLocked: true,
          parent: { select: { email: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: { rules, devices },
    });
  } catch (error) {
    console.error("Admin safe browsing rules error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load Safe Browsing rules.",
      error: error.message,
    });
  }
});

// POST /api/admin/safe-browsing/rules
router.post("/admin/safe-browsing/rules", requireAdminAuth, async (req, res) => {
  try {
    const { childDeviceId, domain, ruleType = "BLOCK", category = "CUSTOM", isActive = true } =
      req.body || {};

    if (!childDeviceId || !domain || !String(domain).trim()) {
      return res.status(400).json({
        success: false,
        message: "Child device and domain/keyword are required.",
      });
    }

    const device = await prisma.childDevice.findUnique({
      where: { id: childDeviceId },
      select: { id: true, parentId: true, deviceName: true },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const normalizedDomain = String(domain)
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");

    const rule = await prisma.websiteRule.upsert({
      where: {
        childDeviceId_domain: {
          childDeviceId,
          domain: normalizedDomain,
        },
      },
      update: {
        ruleType: ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
        category: String(category || "CUSTOM").trim().toUpperCase(),
        isActive: Boolean(isActive),
      },
      create: {
        childDeviceId,
        domain: normalizedDomain,
        ruleType: ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
        category: String(category || "CUSTOM").trim().toUpperCase(),
        isActive: Boolean(isActive),
      },
      include: {
        childDevice: {
          select: {
            id: true,
            deviceName: true,
            isLocked: true,
            parent: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    await invalidateDevicePolicyCache(childDeviceId);
    emitAdminSafeBrowsingPolicyUpdated(req, childDeviceId, device.parentId, "ADMIN_RULE_UPSERTED");

    await logAdminAction(
      req.admin.id,
      "SAFE_BROWSING_RULE_SAVED",
      "WEBSITE_RULE",
      rule.id,
      { childDeviceId, domain: normalizedDomain, ruleType: rule.ruleType, category: rule.category },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Rule "${normalizedDomain}" synced to ${device.deviceName}.`,
      data: rule,
    });
  } catch (error) {
    console.error("Admin save safe browsing rule error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to save Safe Browsing rule.",
      error: error.message,
    });
  }
});

// PATCH /api/admin/safe-browsing/rules/:ruleId
router.patch("/admin/safe-browsing/rules/:ruleId", requireAdminAuth, async (req, res) => {
  try {
    const { ruleId } = req.params;
    const existing = await prisma.websiteRule.findUnique({
      where: { id: ruleId },
      include: { childDevice: { select: { id: true, parentId: true } } },
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: "Rule not found." });
    }

    const updated = await prisma.websiteRule.update({
      where: { id: ruleId },
      data: {
        ...(typeof req.body?.isActive === "boolean" ? { isActive: req.body.isActive } : {}),
        ...(req.body?.ruleType ? { ruleType: req.body.ruleType === "ALLOW" ? "ALLOW" : "BLOCK" } : {}),
      },
    });

    await invalidateDevicePolicyCache(existing.childDeviceId);
    emitAdminSafeBrowsingPolicyUpdated(
      req,
      existing.childDeviceId,
      existing.childDevice?.parentId,
      "ADMIN_RULE_UPDATED",
    );

    return res.status(200).json({
      success: true,
      message: "Safe Browsing rule updated and synced.",
      data: updated,
    });
  } catch (error) {
    console.error("Admin update safe browsing rule error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update Safe Browsing rule.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/safe-browsing/rules/:ruleId
router.delete("/admin/safe-browsing/rules/:ruleId", requireAdminAuth, async (req, res) => {
  try {
    const { ruleId } = req.params;
    const existing = await prisma.websiteRule.findUnique({
      where: { id: ruleId },
      include: { childDevice: { select: { id: true, parentId: true } } },
    });

    if (!existing) {
      return res.status(404).json({ success: false, message: "Rule not found." });
    }

    await prisma.websiteRule.delete({ where: { id: ruleId } });
    await invalidateDevicePolicyCache(existing.childDeviceId);
    emitAdminSafeBrowsingPolicyUpdated(
      req,
      existing.childDeviceId,
      existing.childDevice?.parentId,
      "ADMIN_RULE_DELETED",
    );

    await logAdminAction(
      req.admin.id,
      "SAFE_BROWSING_RULE_DELETED",
      "WEBSITE_RULE",
      ruleId,
      { domain: existing.domain, childDeviceId: existing.childDeviceId },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Deleted rule "${existing.domain}" and synced policy.`,
    });
  } catch (error) {
    console.error("Admin delete safe browsing rule error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete Safe Browsing rule.",
      error: error.message,
    });
  }
});

// GET /api/admin/audit-logs
router.get("/admin/audit-logs", requireAdminAuth, async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const [total, logs] = await Promise.all([
      prisma.adminAuditLog.count(),
      prisma.adminAuditLog.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          details: true,
          ipAddress: true,
          createdAt: true,
          admin: { select: { id: true, name: true, email: true, role: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Admin audit logs error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load audit logs.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/audit-logs/:logId
router.delete("/admin/audit-logs/:logId", requireAdminAuth, async (req, res) => {
  try {
    const { logId } = req.params;
    const existing = await prisma.adminAuditLog.findUnique({ where: { id: logId } });
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Audit log entry not found.",
      });
    }

    await prisma.adminAuditLog.delete({ where: { id: logId } });

    return res.status(200).json({
      success: true,
      message: "Audit log entry deleted.",
    });
  } catch (error) {
    console.error("Admin delete audit log error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to delete audit log entry.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/audit-logs
router.delete("/admin/audit-logs", requireAdminAuth, async (req, res) => {
  try {
    const deleted = await prisma.adminAuditLog.deleteMany({});
    return res.status(200).json({
      success: true,
      message: `Cleared ${deleted.count} audit log(s).`,
      data: { count: deleted.count },
    });
  } catch (error) {
    console.error("Admin clear audit logs error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clear audit logs.",
      error: error.message,
    });
  }
});

// GET /api/admin/team
router.get("/admin/team", requireAdminAuth, async (req, res) => {
  try {
    const admins = await prisma.admin.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        _count: { select: { auditLogs: true } },
      },
    });

    return res.status(200).json({
      success: true,
      data: admins,
    });
  } catch (error) {
    console.error("Admin team list error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load admin team.",
      error: error.message,
    });
  }
});

// PATCH /api/admin/team/:adminId
router.patch("/admin/team/:adminId", requireAdminAuth, async (req, res) => {
  try {
    if (req.admin.role !== "SUPER_ADMIN") {
      return res.status(403).json({
        success: false,
        message: "Only SUPER_ADMIN can modify team members.",
      });
    }

    const { adminId } = req.params;
    if (adminId === req.admin.id && req.body?.isActive === false) {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account.",
      });
    }

    const updateData = {};
    if (typeof req.body?.isActive === "boolean") {
      updateData.isActive = req.body.isActive;
    }
    if (["SUPER_ADMIN", "ADMIN", "SUPPORT"].includes(req.body?.role)) {
      updateData.role = req.body.role;
    }

    const updated = await prisma.admin.update({
      where: { id: adminId },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
      },
    });

    await logAdminAction(
      req.admin.id,
      "ADMIN_TEAM_UPDATED",
      "ADMIN",
      adminId,
      updateData,
      req,
    );

    return res.status(200).json({
      success: true,
      message: "Admin member updated.",
      data: updated,
    });
  } catch (error) {
    console.error("Admin team update error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update team member.",
      error: error.message,
    });
  }
});

// DELETE /api/admin/team/:adminId
router.delete("/admin/team/:adminId", requireAdminAuth, async (req, res) => {
  try {
    if (req.admin.role !== "SUPER_ADMIN") {
      return res.status(403).json({
        success: false,
        message: "Only SUPER_ADMIN can remove team members.",
      });
    }

    const { adminId } = req.params;
    if (adminId === req.admin.id) {
      return res.status(400).json({
        success: false,
        message: "You cannot delete your own active admin account from Team list.",
      });
    }

    const existing = await prisma.admin.findUnique({
      where: { id: adminId },
      select: { id: true, email: true, name: true, role: true },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Admin operator not found.",
      });
    }

    await prisma.admin.delete({ where: { id: adminId } });

    await logAdminAction(
      req.admin.id,
      "ADMIN_TEAM_DELETED",
      "ADMIN",
      adminId,
      { email: existing.email, name: existing.name, role: existing.role },
      req,
    );

    return res.status(200).json({
      success: true,
      message: `Removed admin operator ${existing.email}.`,
    });
  } catch (error) {
    console.error("Admin team delete error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to remove team member.",
      error: error.message,
    });
  }
});

// POST /api/admin/database/clean
router.post("/admin/database/clean", requireAdminAuth, async (req, res) => {
  try {
    const includeAdmins = Boolean(req.body?.includeAdmins);

    const [parents, childDevices] = await Promise.all([
      prisma.parent.findMany({ select: { id: true } }),
      prisma.childDevice.findMany({
        select: { id: true, hardwareId: true, parentId: true },
      }),
    ]);

    const summary = await prisma.$transaction(async (tx) => {
      const deviceRegistry = await tx.deviceRegistry.deleteMany({});
      const childDevicesDeleted = await tx.childDevice.deleteMany({});
      const parentsDeleted = await tx.parent.deleteMany({});
      const auditLogsDeleted = await tx.adminAuditLog.deleteMany({});
      const adminsDeleted = includeAdmins
        ? await tx.admin.deleteMany({})
        : { count: 0 };

      return {
        deviceRegistry: deviceRegistry.count,
        childDevices: childDevicesDeleted.count,
        parents: parentsDeleted.count,
        auditLogs: auditLogsDeleted.count,
        admins: adminsDeleted.count,
      };
    });

    for (const child of childDevices) {
      emitChildUnboundEvents(req, {
        childDeviceId: child.id,
        hardwareId: child.hardwareId,
        parentId: child.parentId,
      });
    }
    emitParentSessionRevoked(
      req,
      parents.map((p) => p.id),
      "DATABASE_CLEANED_BY_ADMIN",
    );
    clearAllLiveData();
    await clearAllPolicyCaches();

    if (!includeAdmins) {
      await logAdminAction(
        req.admin.id,
        "DATABASE_CLEANED",
        "SYSTEM",
        null,
        summary,
        req,
      );
    }

    return res.status(200).json({
      success: true,
      message: includeAdmins
        ? "Entire database wiped including admin accounts."
        : "All application data, devices, parents, logs, and hardware locks cleaned.",
      data: {
        ...summary,
        loggedOut: includeAdmins,
      },
    });
  } catch (error) {
    console.error("Admin database clean error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to clean database.",
      error: error.message,
    });
  }
});

export default router;