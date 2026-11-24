import express from "express";

import { authenticate } from "../middlewares/auth.middleware.js";
import { authenticateDevice } from "../middlewares/device-auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";

import {
  createPolicy,
  getAppPolicies,
  getMyDeviceAppPoliciesHandler,
  updateAppPolicyHandler,
  deleteAppPolicyHandler,
} from "../controllers/app-policy.controller.js";

import {
  createAppPolicySchema,
  updateAppPolicySchema,
} from "../validators/app-policy.validator.js";

const router = express.Router();

// ========== CREATE APP POLICY (PARENT) ==========
router.post(
  "/devices/:deviceId/app-policies",
  authenticate,
  authorize("PARENT"),
  validate(createAppPolicySchema),
  createPolicy,
);

// ========== GET ALL APP POLICIES (PARENT) ==========
router.get(
  "/devices/:deviceId/app-policies",
  authenticate,
  authorize("PARENT"),
  getAppPolicies,
);

// ========== GET APP POLICIES (CHILD DEVICE) ==========
router.get(
  "/my-device/app-policies",
  authenticateDevice,
  getMyDeviceAppPoliciesHandler,
);

// ========== UPDATE APP POLICY (PARENT) ==========
router.patch(
  "/devices/:deviceId/app-policies/:policyId",
  authenticate,
  authorize("PARENT"),
  validate(updateAppPolicySchema),
  updateAppPolicyHandler,
);

// ========== DELETE APP POLICY (PARENT) ==========
router.delete(
  "/devices/:deviceId/app-policies/:policyId",
  authenticate,
  authorize("PARENT"),
  deleteAppPolicyHandler,
);

export default router;
