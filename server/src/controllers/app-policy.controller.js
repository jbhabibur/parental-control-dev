import {
  createAppPolicy,
  getAllAppPolicies,
  updateAppPolicy,
  deleteAppPolicy,
  getMyDeviceAppPolicies,
} from "../services/app-policy.service.js";

import { createAuditLog } from "../services/audit-log.service.js";

// ========== CREATE APP POLICY ==========
export const createPolicy = async (req, res) => {
  try {
    const { deviceId } = req.params;

    // 1. Create policy in PostgreSQL
    const data = await createAppPolicy(req.user.id, deviceId, req.body);

    // 2. Create audit log
    await createAuditLog({
      actorId: req.user.id,
      deviceId,
      action: "APP_POLICY_CREATED",
      entityType: "AppPolicy",
      entityId: data.id,
      metadata: {
        appIdentifier: data.appIdentifier,
        decision: data.decision,
      },
      ipAddress: req.ip,
    });

    // 3. Notify the target Child device through Socket.IO
    const io = req.app.get("io");

    if (io) {
      io.to(`device:${deviceId}`).emit("APP_POLICY_UPDATED", {
        action: "SYNC_REQUIRED",
        policyId: data.id,
      });

      console.log("[SOCKET] APP_POLICY_UPDATED emitted:", {
        deviceId,
        policyId: data.id,
        decision: data.decision,
      });
    } else {
      console.error("[SOCKET] Socket.IO instance not available");
    }

    // 4. Send API response
    return res.status(201).json({
      success: true,
      message: "App policy created successfully",
      data,
    });
  } catch (error) {
    console.error("createPolicy:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to create app policy",
    });
  }
};

// ========== GET ALL APP POLICIES (PARENT) ==========
export const getAppPolicies = async (req, res) => {
  try {
    const data = await getAllAppPolicies(req.user.id, req.params.deviceId);

    return res.status(200).json({
      success: true,
      message: "App policies retrieved successfully",
      data,
    });
  } catch (error) {
    console.error("getAppPolicies:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to retrieve app policies",
    });
  }
};

// ========== GET APP POLICIES (CHILD DEVICE) ==========
export const getMyDeviceAppPoliciesHandler = async (req, res) => {
  try {
    const data = await getMyDeviceAppPolicies(req.device.id);

    return res.status(200).json({
      success: true,
      message: "Device app policies retrieved successfully",
      data,
    });
  } catch (error) {
    console.error("getMyDeviceAppPoliciesHandler:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to retrieve device app policies",
    });
  }
};

// ========== UPDATE APP POLICY ==========
export const updateAppPolicyHandler = async (req, res) => {
  try {
    const data = await updateAppPolicy(
      req.user.id,
      req.params.deviceId,
      req.params.policyId,
      req.body,
    );

    await createAuditLog({
      actorId: req.user.id,
      deviceId: req.params.deviceId,
      action: "APP_POLICY_UPDATED",
      entityType: "AppPolicy",
      entityId: req.params.policyId,
      metadata: {
        appIdentifier: data.appIdentifier,
        decision: data.decision,
      },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "App policy updated successfully",
      data,
    });
  } catch (error) {
    console.error("updateAppPolicyHandler:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to update app policy",
    });
  }
};

// ========== DELETE APP POLICY ==========
export const deleteAppPolicyHandler = async (req, res) => {
  try {
    await deleteAppPolicy(
      req.user.id,
      req.params.deviceId,
      req.params.policyId,
    );

    await createAuditLog({
      actorId: req.user.id,
      deviceId: req.params.deviceId,
      action: "APP_POLICY_DELETED",
      entityType: "AppPolicy",
      entityId: req.params.policyId,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "App policy deleted successfully",
    });
  } catch (error) {
    console.error("deleteAppPolicyHandler:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to delete app policy",
    });
  }
};
