import { Router } from "express";
import { protectParent } from "../middlewares/auth.middleware.js";
import {
  getChildPolicyByHardwareId,
  getDeviceAppManagement,
  updateBlockedApps,
  updateAlwaysAllowedApps,
  updateSingleAppPolicy,
  updateProtectionModes,
  reportDeviceOwnerStatus,
  getAppLimitRules,
  upsertAppLimitRule,
  toggleAppLimitRule,
  deleteAppLimitRule,
  getAppDetailUsage,
  syncAppUsageSessions,
  getDeviceGeofencePlaces,
  createDeviceGeofencePlace,
  deleteDeviceGeofencePlace,
  resolveGoogleMapsGeofenceLink,
  reportChildGpsLocation,
} from "../controllers/app-management.controller.js";
import { reportUninstallCompleted } from "../controllers/permission-request.controller.js";

const router = Router();

// Child Device Policy & Telemetry Sync Routes (no Parent JWT required)
router.get("/child-policy/:hardwareId", getChildPolicyByHardwareId);
router.post("/device-owner-status", reportDeviceOwnerStatus);
router.post("/child-location", reportChildGpsLocation);
router.post("/:deviceId/usage/sync", syncAppUsageSessions);
router.post("/:deviceId/uninstall-complete", reportUninstallCompleted);

// All routes below require valid Parent JWT authentication
router.use(protectParent);

router.get("/:deviceId", getDeviceAppManagement);
router.get("/:deviceId/usage/:packageName", getAppDetailUsage);
router.put("/:deviceId/blocked-apps", updateBlockedApps);
router.put("/:deviceId/allowed-apps", updateAlwaysAllowedApps);
router.patch("/:deviceId/app/:packageName/policy", updateSingleAppPolicy);
router.patch("/:deviceId/protection-modes", updateProtectionModes);
router.get("/:deviceId/limits", getAppLimitRules);
router.post("/:deviceId/limits", upsertAppLimitRule);
router.patch("/:deviceId/limits/:ruleId/toggle", toggleAppLimitRule);
router.delete("/:deviceId/limits/:ruleId", deleteAppLimitRule);

// Geofence Places & Google Maps Link Resolver Routes
router.get("/:deviceId/geofences", getDeviceGeofencePlaces);
router.post("/:deviceId/geofences", createDeviceGeofencePlace);
router.post("/:deviceId/geofences/resolve-map-link", resolveGoogleMapsGeofenceLink);
router.delete("/:deviceId/geofences/:placeId", deleteDeviceGeofencePlace);

export default router;
