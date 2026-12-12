import express from "express";
import {
  generateBindingCode,
  verifyBindingCode,
  completeBinding,
  bindChildDevice,
  getBindingStatus,
  unbindChildDevice,
} from "../controllers/binding.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";
import { pairingRateLimit } from "../middlewares/pairing-rate-limit.middleware.js";

const router = express.Router();

// Parent generates a 9-digit binding code (Requires Parent JWT)
router.post("/generate", protectParent, generateBindingCode);
router.get("/status/:code", protectParent, getBindingStatus);

// Step 1: Child verifies the 9-digit code before granting permissions
router.post("/verify-code", pairingRateLimit, verifyBindingCode);

// Step 2: Child completes final binding after all permissions are granted
router.post("/complete", pairingRateLimit, completeBinding);

// Legacy single-step bind
router.post("/bind", pairingRateLimit, bindChildDevice);

// Parent-only unbind: permanently deletes ChildDevice from DB, sends Child to Pairing Code screen & logs out SafeBrowser
router.post("/unbind", protectParent, unbindChildDevice);
router.delete("/:childDeviceId", protectParent, unbindChildDevice);

export default router;