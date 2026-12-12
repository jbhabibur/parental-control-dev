import express from "express";
import { protectParent } from "../middlewares/auth.middleware.js";
import {
  checkSafeBrowserBindingLogin,
  checkSafeBrowserSession,
  getChildSafeBrowsingPolicy,
  getParentSafeBrowsingPolicy,
  updateSafeBrowsingConfig,
  upsertWebsiteRule,
  deleteWebsiteRule,
  logBrowsingHistory,
  getBrowsingHistory,
  checkDnsAndUrlPolicy,
  testPowerDnsConnection,
} from "../controllers/safe-browsing.controller.js";
import { requireBoundChildForSafeBrowser } from "../middlewares/requireBoundChildForSafeBrowser.js";

const safeBrowsingRouter = express.Router();

// Child / SafeBrowser endpoints (enforces child binding to a parent)
safeBrowsingRouter.post("/login", checkSafeBrowserBindingLogin);
safeBrowsingRouter.get(
  "/session-check",
  requireBoundChildForSafeBrowser,
  checkSafeBrowserSession,
);
safeBrowsingRouter.get(
  "/child-policy/:hardwareId",
  requireBoundChildForSafeBrowser,
  getChildSafeBrowsingPolicy,
);
safeBrowsingRouter.post(
  "/history",
  requireBoundChildForSafeBrowser,
  logBrowsingHistory,
);
safeBrowsingRouter.post(
  "/dns-check",
  requireBoundChildForSafeBrowser,
  checkDnsAndUrlPolicy,
);

// Parent authenticated endpoints
safeBrowsingRouter.get("/:deviceId/policy", protectParent, getParentSafeBrowsingPolicy);
safeBrowsingRouter.patch("/:deviceId/config", protectParent, updateSafeBrowsingConfig);
safeBrowsingRouter.post("/:deviceId/test-dns", protectParent, testPowerDnsConnection);
safeBrowsingRouter.post("/:deviceId/rules", protectParent, upsertWebsiteRule);
safeBrowsingRouter.delete("/:deviceId/rules/:ruleId", protectParent, deleteWebsiteRule);
safeBrowsingRouter.get("/:deviceId/history", protectParent, getBrowsingHistory);

export default safeBrowsingRouter;