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

router.get("/", (req, res) => {
    return res.status(200).json({
        success: true,
        message: "Parental Control API is running",
        status: "OK",
        timestamp: new Date().toISOString(),
    });
});

export default router;