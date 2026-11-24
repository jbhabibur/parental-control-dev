import express from "express";
import {
  syncChildApps,
  getChildInstalledApps,
  getChildUninstalledApps,
} from "../controllers/child-app.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js"; // Adjust to your exact middleware name

const childAppRouter = express.Router();

// Child device syncs all installed apps
// POST /api/child-apps/sync
childAppRouter.post("/sync", syncChildApps);

// Parent fetches currently installed apps for a specific child device
// GET /api/child-apps/:deviceId/installed
childAppRouter.get(
  "/:deviceId/installed",
  protectParent,
  getChildInstalledApps,
);

// Parent fetches uninstalled apps history for a specific child device
// GET /api/child-apps/:deviceId/uninstalled
childAppRouter.get(
  "/:deviceId/uninstalled",
  protectParent,
  getChildUninstalledApps,
);

export default childAppRouter;
