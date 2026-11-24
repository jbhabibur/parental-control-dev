import express from "express";

import { getDeviceScreenTimePolicy } from "../controllers/device-screen-time.controller.js";

import { authenticateDevice } from "../middlewares/device-auth.middleware.js";

const router = express.Router();

// Get screen time policy for authenticated child device
router.get(
  "/screen-time-policy",
  authenticateDevice,
  getDeviceScreenTimePolicy,
);

export default router;
