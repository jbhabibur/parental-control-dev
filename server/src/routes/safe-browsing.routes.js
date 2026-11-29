import express from "express";
import { protectParent } from "../middlewares/auth.middleware.js";
import {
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

const safeBrowsingRouter = express.Router();

// Child / SafeBrowser endpoints
safeBrowsingRouter.get("/child-policy/:hardwareId", getChildSafeBrowsingPolicy);
safeBrowsingRouter.post("/history", logBrowsingHistory);
safeBrowsingRouter.post("/dns-check", checkDnsAndUrlPolicy);

// Parent authenticated endpoints
safeBrowsingRouter.get("/:deviceId/policy", protectParent, getParentSafeBrowsingPolicy);
safeBrowsingRouter.patch("/:deviceId/config", protectParent, updateSafeBrowsingConfig);
safeBrowsingRouter.post("/:deviceId/test-dns", protectParent, testPowerDnsConnection);
safeBrowsingRouter.post("/:deviceId/rules", protectParent, upsertWebsiteRule);
safeBrowsingRouter.delete("/:deviceId/rules/:ruleId", protectParent, deleteWebsiteRule);
safeBrowsingRouter.get("/:deviceId/history", protectParent, getBrowsingHistory);

export default safeBrowsingRouter;
