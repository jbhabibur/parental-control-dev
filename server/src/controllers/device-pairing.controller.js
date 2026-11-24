import {
  generateDevicePairingCode,
  recreateDevicePairingCode,
  verifyDevicePairingCode,
  completeDevicePairing,
  getChildBindingStatus,
  getBoundDevicesForParent,
} from "../services/device-pairing.service.js";
import { createAuditLog } from "../services/audit-log.service.js";

// ========== Generate 6-digit Pairing Code & QR (Parent Only) ==========
export const createPairingCode = async (req, res, next) => {
  try {
    if (req.user.role !== "PARENT") {
      return res.status(403).json({
        success: false,
        message: "Only parent accounts can generate pairing codes",
      });
    }

    const result = await generateDevicePairingCode(req.user.id);

    await createAuditLog({
      actorId: req.user.id,
      action: "PAIRING_CODE_GENERATED",
      entityType: "DevicePairing",
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: "Pairing code and QR generated",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Recreate 6-digit Pairing Code & QR (Parent Only) ==========
export const recreatePairingCode = async (req, res, next) => {
  try {
    if (req.user.role !== "PARENT") {
      return res.status(403).json({
        success: false,
        message: "Only parent accounts can recreate pairing codes",
      });
    }

    const result = await recreateDevicePairingCode(req.user.id);

    await createAuditLog({
      actorId: req.user.id,
      action: "PAIRING_CODE_RECREATED",
      entityType: "DevicePairing",
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: "New pairing code and QR generated",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Verify 6-digit Pairing Code Before Confirmation (Child Device) ==========
export const verifyPairingCode = async (req, res, next) => {
  try {
    const { pairingCode } = req.body;
    const result = await verifyDevicePairingCode(pairingCode);

    return res.status(200).json({
      success: true,
      message: "Valid pairing code",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Get Bound Child Devices (Parent Home Screen) ==========
export const getParentBoundDevices = async (req, res, next) => {
  try {
    const devices = await getBoundDevicesForParent(req.user.id);

    return res.status(200).json({
      success: true,
      data: devices,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Complete Device Pairing (Child Device - 1 Device = 1 Child) ==========
export const completePairing = async (req, res, next) => {
  try {
    const result = await completeDevicePairing(req.body, req);

    await createAuditLog({
      actorId: result.child.id,
      deviceId: result.device.id,
      action: "DEVICE_PAIRED",
      entityType: "Device",
      entityId: result.device.id,
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: result.bindingMessage,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Get Bound Parent Details (Child Device) ==========
export const getBindingStatus = async (req, res, next) => {
  try {
    const deviceId = req.user.deviceId;
    if (!deviceId) {
      return res.status(400).json({
        success: false,
        message: "Device token required",
      });
    }

    const result = await getChildBindingStatus(deviceId);

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};
