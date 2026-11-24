import express from "express";

import healthRouter from "./health.route.js";
import authRouter from "./auth.route.js";
import devicePairingRouter from "./device-pairing.route.js";
import deviceHeartbeatRouter from "./device-heartbeat.route.js";
import deviceRefreshRouter from "./device-refresh.route.js";
import deviceLogoutRouter from "./device-logout.route.js";
import deviceRouter from "./device.route.js";
import devicePermissionRouter from "./device-permission.route.js";
import permissionRequestRouter from "./permission-request.route.js";
import deviceScreenTimeRouter from "./device-screen-time.route.js";
import screenTimeRouter from "./screen-time.route.js";
import screenTimeRequestRouter from "./screen-time-request.route.js";
import appUsageRouter from "./app-usage.route.js";
import deviceActivityRouter from "./device-activity.route.js";
import remoteCommandRouter from "./remote-command.route.js";
import dnsPolicyRouter from "./dns-policy.route.js";
import domainCategoryRouter from "./domain-category.route.js";
import browserHistoryRouter from "./browser-history.route.js";
import securityAlertRouter from "./security-alert.route.js";
import notificationRouter from "./notification.route.js";
import locationRouter from "./location.route.js";
import appPolicyRouter from "./app-policy.route.js";
import mfaRouter from "./mfa.route.js";
import auditLogRouter from "./audit-log.route.js";

import childRouter from "./child.route.js";
import childProfileRouter from "./child-profile.route.js";
import childDevicePermissionRouter from "./child-device-permission.route.js";

const router = express.Router();

// ==========================================
// HEALTH
// ==========================================

router.use("/health", healthRouter);

// ==========================================
// DEVICE PAIRING
// ==========================================

router.use("/device-pairing", devicePairingRouter);

// ==========================================
// DEVICE HEARTBEAT
// ==========================================

router.use("/device-heartbeat", deviceHeartbeatRouter);

// ==========================================
// AUTHENTICATION
// ==========================================

router.use("/auth", authRouter);

// ==========================================
// DEVICE SESSION
// ==========================================

router.use("/device-refresh", deviceRefreshRouter);
router.use("/device-logout", deviceLogoutRouter);

// ==========================================
// DEVICE MANAGEMENT
// ==========================================

router.use("/devices", deviceRouter);
router.use("/devices", devicePermissionRouter);

// ==========================================
// DEVICE PERMISSION
// ==========================================

router.use("/device", permissionRequestRouter);
router.use("/device", deviceScreenTimeRouter);
router.use("/device", childDevicePermissionRouter);

// ==========================================
// SCREEN TIME POLICY & APP LIMITS
// ==========================================

router.use("/", screenTimeRouter);

// ==========================================
// SCREEN TIME EXTENSION REQUESTS
// ==========================================

router.use("/screen-time-requests", screenTimeRequestRouter);

// ==========================================
// APP USAGE & DEVICE ACTIVITY
// ==========================================

router.use("/", appUsageRouter);
router.use("/", deviceActivityRouter);

// ==========================================
// REMOTE COMMAND
// ==========================================

router.use("/", remoteCommandRouter);

// ==========================================
// DNS POLICY & DOMAIN CATEGORY
// ==========================================

router.use("/", dnsPolicyRouter);
router.use("/", domainCategoryRouter);

// ==========================================
// BROWSER HISTORY
// ==========================================

router.use("/", browserHistoryRouter);

// ==========================================
// SECURITY & NOTIFICATIONS
// ==========================================

router.use("/", securityAlertRouter);
router.use("/", notificationRouter);

// ==========================================
// LOCATION
// ==========================================

router.use("/", locationRouter);

// ==========================================
// APPLICATION MANAGEMENT
// ==========================================

router.use("/", appPolicyRouter);

// ==========================================
// MFA / 2FA
// ==========================================

router.use("/auth/mfa", mfaRouter);

// ==========================================
// AUDIT LOG
// ==========================================

router.use("/", auditLogRouter);

// ==========================================
// CHILD MANAGEMENT
// ==========================================

router.use("/children", childRouter);

// ==========================================
// CHILD PROFILE
// ==========================================

router.use("/children", childProfileRouter);

export default router;
