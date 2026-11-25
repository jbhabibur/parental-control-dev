import express from "express";
import {
  checkDeviceRole,
  verifyChildDevice,
} from "../controllers/device.controller.js";

const deviceRouter = express.Router();

// Check if a physical device is already locked to a role (PARENT or CHILD)
deviceRouter.get("/role/:hardwareId", checkDeviceRole);

// Verify child device session + hardwareId (with auto-recovery if local storage cleared)
deviceRouter.post("/verify-child", verifyChildDevice);

export default deviceRouter;
