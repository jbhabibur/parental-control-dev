import {
  getChildProfile,
  updateChildProfile,
  updateParentChildProfile as updateParentChildProfileService,
} from "../services/child-profile.service.js";

import { createAuditLog } from "../services/audit-log.service.js";

// ========================================
// Get Own Profile (CHILD)
// ========================================
export const getMyChildProfile = async (req, res, next) => {
  try {
    const profile = await getChildProfile(req.user.id);

    if (!profile) {
      return res.status(404).json({
        success: false,
        message: "Child profile not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Child profile retrieved successfully",
      data: profile,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// Update Own Profile (CHILD)
// ========================================
export const updateMyChildProfile = async (req, res, next) => {
  try {
    const { name, avatar, birthYear, birthMonth } = req.body;

    const profile = await updateChildProfile(
      req.user.id,
      {
        name,
        avatar,
        birthYear,
        birthMonth,
      },
      req.file,
    );

    await createAuditLog({
      actorId: req.user.id,
      action: "CHILD_PROFILE_UPDATED",
      entityType: "User",
      entityId: req.user.id,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "Child profile updated successfully",
      data: profile,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// Update Child Profile (PARENT)
// ========================================
export const updateParentChildProfile = async (req, res, next) => {
  try {
    const { childId } = req.params;
    const { name, avatar, birthYear, birthMonth } = req.body;

    const profile = await updateParentChildProfileService(
      req.user.id,
      childId,
      {
        name,
        avatar,
        birthYear,
        birthMonth,
      },
      req.file,
    );

    await createAuditLog({
      actorId: req.user.id,
      action: "CHILD_PROFILE_UPDATED_BY_PARENT",
      entityType: "User",
      entityId: childId,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "Child profile updated successfully",
      data: profile,
    });
  } catch (error) {
    next(error);
  }
};
