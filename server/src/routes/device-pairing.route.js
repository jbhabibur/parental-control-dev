import express from "express";

import {
  createPairingCode,
  recreatePairingCode,
  verifyPairingCode,
  completePairing,
  getBindingStatus,
  getParentBoundDevices,
} from "../controllers/device-pairing.controller.js";

import {
  pairingSchema,
  completePairingSchema,
} from "../validators/device-pairing.validator.js";

import { validate } from "../middlewares/validate.middleware.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";
import { pairingRateLimit } from "../middlewares/pairing-rate-limit.middleware.js";

const router = express.Router();

// Generate 6-digit pairing code & QR (Parent only)
router.post(
  "/generate",
  authenticate,
  authorize("PARENT"),
  validate(pairingSchema),
  createPairingCode,
);

// Recreate / Refresh 6-digit pairing code & QR (invalidates previous pending code)
router.post(
  "/recreate",
  authenticate,
  authorize("PARENT"),
  validate(pairingSchema),
  recreatePairingCode,
);

// Verify pairing code & get guardian Gmail/Phone before confirmation (Child device)
router.post("/verify", pairingRateLimit, verifyPairingCode);

// Get bound child devices for Parent Home Screen
router.get(
  "/parent/devices",
  authenticate,
  authorize("PARENT"),
  getParentBoundDevices,
);

// Complete device pairing (Child device - 1 Device = 1 Child)
router.post(
  "/complete",
  pairingRateLimit,
  validate(completePairingSchema),
  completePairing,
);

// Check bound parent details (Child device)
router.get("/status", authenticate, authorize("CHILD"), getBindingStatus);

export default router;
