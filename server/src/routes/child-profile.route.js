import express from "express";

import {
  getMyChildProfile,
  updateMyChildProfile,
  updateParentChildProfile,
} from "../controllers/child-profile.controller.js";

import { authenticate } from "../middlewares/auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";
import { uploadAvatar } from "../middlewares/upload.middleware.js";

const router = express.Router();

// ========================================
// CHILD: Get Own Profile
// GET /api/children/profile
// ========================================
router.get("/profile", authenticate, authorize("CHILD"), getMyChildProfile);

// ========================================
// CHILD: Update Own Profile
// PUT /api/children/profile
// ========================================
router.put(
  "/profile",
  authenticate,
  authorize("CHILD"),
  uploadAvatar,
  updateMyChildProfile,
);

// ========================================
// PARENT: Update Child Profile
// PUT /api/children/:childId/profile
// ========================================
router.put(
  "/:childId/profile",
  authenticate,
  authorize("PARENT"),
  uploadAvatar,
  updateParentChildProfile,
);

export default router;
