import express from "express";
import {
  generateBindingCode,
  bindChildDevice,
} from "../controllers/binding.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";

const router = express.Router();

// Parent generates a 9-digit binding code (Requires Parent JWT)
router.post("/generate", protectParent, generateBindingCode);

// Child binds its physical device using the 9-digit code
router.post("/bind", bindChildDevice);

export default router;
