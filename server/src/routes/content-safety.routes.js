import express from "express";
import {
  syncChildNotifications,
  getChildNotifications,
  syncChildCallsAndSms,
  getChildCallsAndSms,
} from "../controllers/content-safety.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";

const contentSafetyRouter = express.Router();

// Child sync endpoints
contentSafetyRouter.post("/notifications/sync", syncChildNotifications);
contentSafetyRouter.post("/calls-sms/sync", syncChildCallsAndSms);

// Parent read endpoints
contentSafetyRouter.get("/:deviceId/notifications", protectParent, getChildNotifications);
contentSafetyRouter.get("/:deviceId/calls-sms", protectParent, getChildCallsAndSms);

export default contentSafetyRouter;
