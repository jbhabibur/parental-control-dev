import express from "express";
import parentAuthRouter from "./parent-auth.route.js";
import deviceRouter from "./device.route.js";
import bindingRouter from "./binding.route.js";
import childAppRouter from "./child-app.route.js";
import parentDashboardRouter from "./parent-dashboard.route.js";
import appManagementRouter from "./app-management.routes.js";
import safeBrowsingRouter from "./safe-browsing.routes.js";
import remoteMediaRouter from "./remote-media.routes.js";
import contentSafetyRouter from "./content-safety.routes.js";

const router = express.Router();

// ==========================================
// PARENT AUTHENTICATION
// ==========================================
router.use("/parent-auth", parentAuthRouter);

// ==========================================
// PARENT DASHBOARD
// ==========================================
router.use("/parent/dashboard", parentDashboardRouter);

// ==========================================
// DEVICE ROLE CHECK
// ==========================================
router.use("/device", deviceRouter);

// ==========================================
// DEVICE BINDING (9-Digit Code)
// ==========================================
router.use("/binding", bindingRouter);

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

export default router;
