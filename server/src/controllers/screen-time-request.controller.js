import { prisma } from "../config/database.js";

// ==========================================
// HELPERS
// ==========================================

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    message,
  });
};

const getRequestAccess = async (requestId, user) => {
  const request = await prisma.screenTimeRequest.findUnique({
    where: { id: requestId },
    include: {
      device: {
        include: {
          child: true,
        },
      },
    },
  });

  if (!request) {
    return { error: "Request not found", status: 404 };
  }

  if (user.role === "CHILD" && request.device.childId !== user.id) {
    return { error: "Access denied", status: 403 };
  }

  if (user.role === "PARENT" && request.device.child?.parentId !== user.id) {
    return { error: "Access denied", status: 403 };
  }

  return { request };
};

// ==========================================
// CHILD: CREATE REQUEST
// ==========================================

export const createScreenTimeRequest = async (req, res) => {
  try {
    const { deviceId, requestType, appPackageName, requestedMinutes, reason } =
      req.body;

    if (req.user.role !== "CHILD") {
      return sendError(res, 403, "Only child can create requests");
    }

    const device = await prisma.device.findFirst({
      where: {
        id: deviceId,
        childId: req.user.id,
      },
    });

    if (!device) {
      return sendError(res, 404, "Device not found");
    }

    if (!Number.isInteger(requestedMinutes) || requestedMinutes <= 0) {
      return sendError(res, 400, "Invalid requested minutes");
    }

    if (!["DAILY", "APP"].includes(requestType)) {
      return sendError(res, 400, "Invalid request type");
    }

    if (requestType === "APP" && !appPackageName) {
      return sendError(res, 400, "App package name is required");
    }

    const request = await prisma.screenTimeRequest.create({
      data: {
        deviceId,
        requestType,
        appPackageName: requestType === "APP" ? appPackageName : null,
        requestedMinutes,
        reason,
        status: "PENDING",
      },
    });

    return res.status(201).json({
      success: true,
      message: "Screen time request submitted successfully",
      data: request,
    });
  } catch (error) {
    console.error("createScreenTimeRequest:", error);

    return sendError(res, 500, "Failed to create screen time request");
  }
};

// ==========================================
// CHILD: GET MY REQUESTS
// ==========================================

export const getMyScreenTimeRequests = async (req, res) => {
  try {
    if (req.user.role !== "CHILD") {
      return sendError(res, 403, "Only child can view own requests");
    }

    const requests = await prisma.screenTimeRequest.findMany({
      where: {
        device: {
          childId: req.user.id,
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return res.status(200).json({
      success: true,
      message: "Your requests fetched successfully",
      data: requests,
    });
  } catch (error) {
    console.error("getMyScreenTimeRequests:", error);

    return sendError(res, 500, "Failed to fetch requests");
  }
};

// ==========================================
// CHILD: UPDATE OWN REQUEST
// ==========================================

export const updateScreenTimeRequest = async (req, res) => {
  try {
    if (req.user.role !== "CHILD") {
      return sendError(res, 403, "Only child can update own requests");
    }

    const access = await getRequestAccess(req.params.id, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const request = access.request;

    if (request.status !== "PENDING") {
      return sendError(res, 400, "Only pending requests can be updated");
    }

    const { requestedMinutes, reason } = req.body;

    if (
      requestedMinutes !== undefined &&
      (!Number.isInteger(requestedMinutes) || requestedMinutes <= 0)
    ) {
      return sendError(res, 400, "Invalid requested minutes");
    }

    const updatedRequest = await prisma.screenTimeRequest.update({
      where: { id: request.id },
      data: {
        ...(requestedMinutes !== undefined && { requestedMinutes }),
        ...(reason !== undefined && { reason }),
      },
    });

    return res.status(200).json({
      success: true,
      message: "Request updated successfully",
      data: updatedRequest,
    });
  } catch (error) {
    console.error("updateScreenTimeRequest:", error);

    return sendError(res, 500, "Failed to update request");
  }
};

// ==========================================
// CHILD: DELETE OWN REQUEST
// ==========================================

export const deleteScreenTimeRequest = async (req, res) => {
  try {
    const access = await getRequestAccess(req.params.id, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const request = access.request;

    if (request.status !== "PENDING") {
      return sendError(res, 400, "Only pending requests can be deleted");
    }

    await prisma.screenTimeRequest.delete({
      where: { id: request.id },
    });

    return res.status(200).json({
      success: true,
      message: "Request deleted successfully",
    });
  } catch (error) {
    console.error("deleteScreenTimeRequest:", error);

    return sendError(res, 500, "Failed to delete request");
  }
};

// ==========================================
// PARENT: GET PENDING REQUESTS
// ==========================================

export const getPendingScreenTimeRequests = async (req, res) => {
  try {
    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can view pending requests");
    }

    const requests = await prisma.screenTimeRequest.findMany({
      where: {
        status: "PENDING",
        device: {
          child: {
            parentId: req.user.id,
          },
        },
      },
      include: {
        device: {
          include: {
            child: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return res.status(200).json({
      success: true,
      message: "Pending requests fetched successfully",
      data: requests,
    });
  } catch (error) {
    console.error("getPendingScreenTimeRequests:", error);

    return sendError(res, 500, "Failed to fetch pending requests");
  }
};

// ==========================================
// PARENT: GET CHILD REQUESTS
// ==========================================

export const getChildScreenTimeRequests = async (req, res) => {
  try {
    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can view child requests");
    }

    const { childId } = req.params;

    const child = await prisma.child.findFirst({
      where: {
        id: childId,
        parentId: req.user.id,
      },
    });

    if (!child) {
      return sendError(res, 404, "Child not found");
    }

    const requests = await prisma.screenTimeRequest.findMany({
      where: {
        device: {
          childId,
        },
      },
      include: {
        device: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return res.status(200).json({
      success: true,
      message: "Child requests fetched successfully",
      data: requests,
    });
  } catch (error) {
    console.error("getChildScreenTimeRequests:", error);

    return sendError(res, 500, "Failed to fetch child requests");
  }
};

// ==========================================
// PARENT: APPROVE REQUEST
// ==========================================

export const approveScreenTimeRequest = async (req, res) => {
  try {
    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can approve requests");
    }

    const access = await getRequestAccess(req.params.id, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    const request = access.request;

    if (request.status !== "PENDING") {
      return sendError(res, 400, "Request is not pending");
    }

    const updatedRequest = await prisma.$transaction(async (tx) => {
      const approved = await tx.screenTimeRequest.update({
        where: { id: request.id },
        data: {
          status: "APPROVED",
          reviewedAt: new Date(),
        },
      });

      if (request.requestType === "DAILY") {
        await tx.screenTimePolicy.update({
          where: { deviceId: request.deviceId },
          data: {
            dailyLimitMinutes: {
              increment: request.requestedMinutes,
            },
          },
        });
      } else if (request.requestType === "APP") {
        await tx.perAppLimit.updateMany({
          where: {
            deviceId: request.deviceId,
            packageName: request.appPackageName,
          },
          data: {
            dailyLimitMinutes: {
              increment: request.requestedMinutes,
            },
          },
        });
      }

      return approved;
    });

    return res.status(200).json({
      success: true,
      message: "Request approved successfully",
      data: updatedRequest,
    });
  } catch (error) {
    console.error("approveScreenTimeRequest:", error);

    return sendError(res, 500, "Failed to approve request");
  }
};

// ==========================================
// PARENT: REJECT REQUEST
// ==========================================

export const rejectScreenTimeRequest = async (req, res) => {
  try {
    if (req.user.role !== "PARENT") {
      return sendError(res, 403, "Only parent can reject requests");
    }

    const access = await getRequestAccess(req.params.id, req.user);

    if (access.error) {
      return sendError(res, access.status, access.error);
    }

    if (access.request.status !== "PENDING") {
      return sendError(res, 400, "Request is not pending");
    }

    const updatedRequest = await prisma.screenTimeRequest.update({
      where: { id: req.params.id },
      data: {
        status: "REJECTED",
        reviewedAt: new Date(),
      },
    });

    return res.status(200).json({
      success: true,
      message: "Request rejected successfully",
      data: updatedRequest,
    });
  } catch (error) {
    console.error("rejectScreenTimeRequest:", error);

    return sendError(res, 500, "Failed to reject request");
  }
};
