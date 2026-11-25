import { Router } from "express";
import { protectParent } from "../middlewares/auth.middleware.js";
import {
  getDeviceAppManagement,
  updateBlockedApps,
  updateAlwaysAllowedApps,
  upsertAppLimitRule,
  deleteAppLimitRule,
  getAppDetailUsage,
  syncAppUsageSessions,
} from "../controllers/app-management.controller.js";

const router = Router();

// Child Device Telemetry Sync Route (uses hardwareId verification inside controller)
router.post("/:deviceId/usage/sync", syncAppUsageSessions);

// All routes below require valid Parent JWT authentication
router.use(protectParent);

router.get("/:deviceId", getDeviceAppManagement);
router.get("/:deviceId/usage/:packageName", getAppDetailUsage);
router.put("/:deviceId/blocked-apps", updateBlockedApps);
router.put("/:deviceId/allowed-apps", updateAlwaysAllowedApps);
router.post("/:deviceId/limits", upsertAppLimitRule);
router.delete("/:deviceId/limits/:ruleId", deleteAppLimitRule);

export default router;
