import express from "express";

import { authenticate } from "../middlewares/auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";

// Screen Time Request Controllers
import {
  createScreenTimeRequest,
  getMyScreenTimeRequests,
  updateScreenTimeRequest,
  deleteScreenTimeRequest,
  getPendingScreenTimeRequests,
  getChildScreenTimeRequests,
  approveScreenTimeRequest,
  rejectScreenTimeRequest,
} from "../controllers/screen-time-request.controller.js";

const router = express.Router();

// ==========================================
// CHILD: SCREEN TIME REQUESTS
// ==========================================

// Child: Create Screen Time Extension Request
router.post("/", authenticate, authorize("CHILD"), createScreenTimeRequest);

// Child: Get Own Screen Time Requests
router.get(
  "/my-requests",
  authenticate,
  authorize("CHILD"),
  getMyScreenTimeRequests,
);

// Child: Update Own Pending Request
router.patch("/:id", authenticate, authorize("CHILD"), updateScreenTimeRequest);

// Child: Delete Own Pending Request
router.delete(
  "/:id",
  authenticate,
  authorize("CHILD"),
  deleteScreenTimeRequest,
);

// ==========================================
// PARENT: VIEW SCREEN TIME REQUESTS
// ==========================================

// Parent: Get All Pending Requests
router.get(
  "/pending",
  authenticate,
  authorize("PARENT"),
  getPendingScreenTimeRequests,
);

// Parent: Get Specific Child's Requests
router.get(
  "/child/:childId",
  authenticate,
  authorize("PARENT"),
  getChildScreenTimeRequests,
);

// ==========================================
// PARENT: APPROVE / REJECT REQUESTS
// ==========================================

// Parent: Approve Request
router.patch(
  "/:id/approve",
  authenticate,
  authorize("PARENT"),
  approveScreenTimeRequest,
);

// Parent: Reject Request
router.patch(
  "/:id/reject",
  authenticate,
  authorize("PARENT"),
  rejectScreenTimeRequest,
);

export default router;
