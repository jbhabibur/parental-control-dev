import express from "express";

import { authenticate } from "../middlewares/auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";

import {
  getPolicy,
  createPolicy,
  updatePolicy,
  deletePolicy,
  getAppLimits,
  createAppLimit,
  updateAppLimit,
  deleteAppLimit,
} from "../controllers/screen-time.controller.js";

import {
  createScreenTimePolicySchema,
  updateScreenTimePolicySchema,
  createPerAppLimitSchema,
  updatePerAppLimitSchema,
} from "../validators/screen-time.validator.js";

const router = express.Router();

// TOTAL SCREEN TIME POLICY

router.get(
  "/devices/:deviceId/screen-time-policy",
  authenticate,
  authorize("PARENT", "CHILD"),
  getPolicy,
);

router.post(
  "/devices/:deviceId/screen-time-policy",
  authenticate,
  authorize("PARENT"),
  validate(createScreenTimePolicySchema),
  createPolicy,
);

router.patch(
  "/devices/:deviceId/screen-time-policy",
  authenticate,
  authorize("PARENT"),
  validate(updateScreenTimePolicySchema),
  updatePolicy,
);

router.delete(
  "/devices/:deviceId/screen-time-policy",
  authenticate,
  authorize("PARENT"),
  deletePolicy,
);

// INDIVIDUAL APP LIMITS

router.get(
  "/devices/:deviceId/app-limits",
  authenticate,
  authorize("PARENT", "CHILD"),
  getAppLimits,
);

router.post(
  "/devices/:deviceId/app-limits",
  authenticate,
  authorize("PARENT"),
  validate(createPerAppLimitSchema),
  createAppLimit,
);

router.patch(
  "/devices/:deviceId/app-limits/:limitId",
  authenticate,
  authorize("PARENT"),
  validate(updatePerAppLimitSchema),
  updateAppLimit,
);

router.delete(
  "/devices/:deviceId/app-limits/:limitId",
  authenticate,
  authorize("PARENT"),
  deleteAppLimit,
);

export default router;
