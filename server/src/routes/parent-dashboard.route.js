import express from "express";
import { protectParent } from "../middlewares/auth.middleware.js";
import { getParentDashboard } from "../controllers/parent-dashboard.controller.js";

const router = express.Router();

// Get Parent Dashboard Data
router.get("/", protectParent, getParentDashboard);

export default router;
