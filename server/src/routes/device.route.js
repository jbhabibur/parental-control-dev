import express from "express";
import {
  checkDeviceRole,
  verifyChildDevice,
  unbindChildDevice,
  reportMissingPermissions,
} from "../controllers/device.controller.js";
import {
  createPermissionRequest,
  respondToPermissionRequest,
  getPermissionRequests,
} from "../controllers/permission-request.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";

const deviceRouter = express.Router();

// Check if a physical device is already locked to a role (PARENT or CHILD)
deviceRouter.get("/role/:hardwareId", checkDeviceRole);

// Verify child device session + hardwareId (with auto-recovery if local storage cleared)
deviceRouter.post("/verify-child", verifyChildDevice);

// Unbind a child device from the authenticated parent's family list
deviceRouter.delete("/:childDeviceId/unbind", protectParent, unbindChildDevice);

// Child reports disabled/missing permissions -> alerts parent_${parentId}
deviceRouter.post("/permission-status", reportMissingPermissions);

// ==========================================
// PERMISSION REQUESTS (Child <-> Parent)
// ==========================================

// Child sends permission request -> saves to DB + alerts parent_${parentId}
deviceRouter.post("/permission-request", createPermissionRequest);

// Parent responds (APPROVED / REJECTED) -> updates DB + pushes policy to child_${hardwareId}
deviceRouter.post(
  "/permission-request/:id/respond",
  protectParent,
  respondToPermissionRequest,
);

// Get pending & historical permission requests for a child device
deviceRouter.get(
  "/permission-requests/:childDeviceId",
  protectParent,
  getPermissionRequests,
);

export default deviceRouter;
