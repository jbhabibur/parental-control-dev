import express from "express";
import {
  syncChildTelemetry,
  startRemoteMediaSession,
  stopRemoteMediaSession,
  switchRemoteCamera,
  uploadRemoteMediaFrame,
  reportRemoteMediaStatus,
  getRemoteMediaSessions,
  getChildRemoteMediaCommand,
} from "../controllers/remote-media.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";

const remoteMediaRouter = express.Router();

// Child telemetry (battery, charging, wifi/mobile data)
remoteMediaRouter.post("/telemetry", syncChildTelemetry);

// Child polls active remote camera / mirroring command
remoteMediaRouter.get("/child-command/:hardwareId", getChildRemoteMediaCommand);

// Child streams JPEG frames & status updates
remoteMediaRouter.post("/:deviceId/frame", uploadRemoteMediaFrame);
remoteMediaRouter.post("/:deviceId/status", reportRemoteMediaStatus);

// Parent controls & session history
remoteMediaRouter.post("/:deviceId/start", protectParent, startRemoteMediaSession);
remoteMediaRouter.post("/:deviceId/stop", protectParent, stopRemoteMediaSession);
remoteMediaRouter.post("/:deviceId/switch-camera", protectParent, switchRemoteCamera);
remoteMediaRouter.get("/:deviceId/sessions", protectParent, getRemoteMediaSessions);

export default remoteMediaRouter;
