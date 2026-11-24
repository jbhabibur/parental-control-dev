import {
  createChildAccount,
  getParentChildren,
} from "../services/child.service.js";

import { createAuditLog } from "../services/audit-log.service.js";

// ========================================
// Create Child Account (PARENT)
// ========================================
export const createChild = async (req, res, next) => {
  try {
    const child = await createChildAccount(req.user.id, req.body);

    await createAuditLog({
      actorId: req.user.id,
      action: "CHILD_ACCOUNT_CREATED",
      entityType: "User",
      entityId: child.id,
      metadata: {
        childName: child.name,
      },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: "Child account created successfully",
      data: child,
    });
  } catch (error) {
    next(error);
  }
};

// ========================================
// Get Parent's Children (PARENT)
// ========================================
export const getChildren = async (req, res, next) => {
  try {
    const children = await getParentChildren(req.user.id);

    return res.status(200).json({
      success: true,
      message: "Children retrieved successfully",
      data: children,
    });
  } catch (error) {
    next(error);
  }
};
