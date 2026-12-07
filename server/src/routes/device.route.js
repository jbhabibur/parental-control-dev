import express from "express";
import {
  checkDeviceRole,
  verifyChildDevice,
  unbindChildDevice,
  reportMissingPermissions,
  getChildDevicePermissionsStatus,
  reportScreenEvent,
  getDeviceScreenEvents,
  syncDeviceGallery,
  uploadGalleryHighRes,
  getDeviceGallery,
  getDeviceGalleryHighRes,
  streamDeviceGalleryMediaFile,
  deleteDeviceGalleryPhotos,
  deleteSingleGalleryMedia,
  confirmGalleryDelete,
  toggleGalleryDeleteProtection,
  updateDeviceRemoteControls,
  verifyChildLockPin,
} from "../controllers/device.controller.js";
import {
  createPermissionRequest,
  respondToPermissionRequest,
  getPermissionRequests,
  reportUninstallCompleted,
  searchPlayStoreApps,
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
deviceRouter.get("/:childDeviceId/permissions-status", protectParent, getChildDevicePermissionsStatus);

// Child reports screen ON/OFF events & syncs gallery thumbnails / high-res
deviceRouter.post("/screen-event", reportScreenEvent);
deviceRouter.post("/gallery-sync", syncDeviceGallery);
deviceRouter.post("/gallery-highres", uploadGalleryHighRes);
deviceRouter.post("/gallery-delete-confirm", confirmGalleryDelete);

// Parent fetches screen ON/OFF events & gallery photos (plus HD & delete)
deviceRouter.get("/:childDeviceId/screen-events", protectParent, getDeviceScreenEvents);
deviceRouter.get("/:childDeviceId/gallery", protectParent, getDeviceGallery);
deviceRouter.get("/:childDeviceId/gallery/:mediaId/highres", protectParent, getDeviceGalleryHighRes);
deviceRouter.get("/:childDeviceId/gallery/:mediaId/file", streamDeviceGalleryMediaFile);
deviceRouter.post("/:childDeviceId/gallery/delete", protectParent, deleteDeviceGalleryPhotos);
deviceRouter.delete("/:childDeviceId/gallery/:mediaId", protectParent, deleteSingleGalleryMedia);
deviceRouter.post("/:childDeviceId/gallery-protection", protectParent, toggleGalleryDeleteProtection);

// Parent toggles Screen ON/OFF (lock) and Internet ON/OFF on child device
deviceRouter.post(
  "/:childDeviceId/remote-controls",
  protectParent,
  updateDeviceRemoteControls,
);
deviceRouter.post("/verify-lock-pin", verifyChildLockPin);

// ==========================================
// PERMISSION & UNINSTALL REQUESTS (Child <-> Parent)
// ==========================================

// Child sends permission / uninstall request -> saves to DB + alerts parent_${parentId}
deviceRouter.get("/playstore-search", searchPlayStoreApps);
deviceRouter.post("/permission-request", createPermissionRequest);

// Child native PackageAndBootReceiver confirms package removal -> marks request COMPLETED
deviceRouter.post("/uninstall-complete", reportUninstallCompleted);

// Child fetches its own request history by hardwareId or childDeviceId
deviceRouter.get("/child-requests/:childDeviceId", getPermissionRequests);

// Parent responds (APPROVED / REJECTED) -> updates DB + pushes policy to child_${hardwareId}
deviceRouter.post(
  "/permission-request/:id/respond",
  protectParent,
  respondToPermissionRequest,
);

// Get pending & historical permission requests for a child device (Parent authenticated)
deviceRouter.get(
  "/permission-requests/:childDeviceId",
  protectParent,
  getPermissionRequests,
);

export default deviceRouter;
