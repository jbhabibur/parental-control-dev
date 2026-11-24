import express from "express";

import { getMyDevicePermissions } from "../controllers/child-device-permission.controller.js";

import { getMyDeviceAppPoliciesHandler } from "../controllers/app-policy.controller.js";

import { authenticateDevice } from "../middlewares/device-auth.middleware.js";

const router = express.Router();

// Get permissions for authenticated child device
router.get("/permissions", authenticateDevice, getMyDevicePermissions);

// Get app policies for authenticated child device
router.get("/app-policies", authenticateDevice, getMyDeviceAppPoliciesHandler);

export default router;
