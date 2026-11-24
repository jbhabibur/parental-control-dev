import {
  registerUser,
  loginUser,
  authenticateWithGoogle,
  verifyLoginMfa,
  refreshUserToken,
  logoutUser,
  requestVerificationCode,
  confirmVerificationCode,
} from "../services/auth.service.js";

import { createAuditLog } from "../services/audit-log.service.js";

const resolveTargetFromBody = (body = {}) => {
  if (typeof body.target === "string" && body.target.trim()) {
    return body.target.trim();
  }

  const channel = body.channel === "whatsapp" ? "whatsapp" : "email";
  if (channel === "whatsapp") {
    return body.phone?.trim() || body.email?.trim();
  }

  return body.email?.trim() || body.phone?.trim();
};

// ========== Parent Registration ==========
export const register = async (req, res, next) => {
  try {
    const result = await registerUser(req.body, req);

    await createAuditLog({
      actorId: result.user.id,
      action: "PARENT_REGISTERED",
      entityType: "User",
      entityId: result.user.id,
      metadata: {
        channel: req.body.channel || "email",
      },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message:
        result.message ||
        "Registration successful. Please verify your account with the OTP code.",
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Parent Google Sign-In / Registration ==========
export const googleAuth = async (req, res, next) => {
  try {
    const { idToken } = req.body;
    const result = await authenticateWithGoogle(idToken, req);

    await createAuditLog({
      actorId: result.user.id,
      action: result.isNewUser
        ? "PARENT_GOOGLE_REGISTERED"
        : "PARENT_GOOGLE_LOGIN",
      entityType: "User",
      entityId: result.user.id,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: result.isNewUser
        ? "Google registration successful"
        : "Google login successful",
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Send Verification OTP (Email / WhatsApp) ==========
export const sendVerification = async (req, res, next) => {
  try {
    const target = resolveTargetFromBody(req.body);
    const channel = req.body.channel === "whatsapp" ? "whatsapp" : "email";

    const result = await requestVerificationCode({ target, channel });

    await createAuditLog({
      actorId: result.userId || null,
      action: "VERIFICATION_OTP_SENT",
      entityType: "User",
      entityId: result.userId || null,
      metadata: { channel: result.channel },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: `Verification code sent via ${result.channel}`,
      target: result.target,
      channel: result.channel,
      expiresInMinutes: result.expiresInMinutes,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Verify OTP Code ==========
export const verifyCode = async (req, res, next) => {
  try {
    const target = resolveTargetFromBody(req.body);
    const { code } = req.body;

    const result = await confirmVerificationCode({ target, code });

    await createAuditLog({
      actorId: result.user?.id || null,
      action: "VERIFICATION_OTP_VERIFIED",
      entityType: "User",
      entityId: result.user?.id || null,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "Account verified successfully. You can now log in.",
      verified: true,
      user: result.user,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Parent Login Only ==========
export const login = async (req, res, next) => {
  try {
    const result = await loginUser(req.body, req);

    // Strictly ensure only PARENT role can log in via credentials
    if (result.user?.role && result.user.role !== "PARENT") {
      return res.status(403).json({
        success: false,
        message: "Only parent accounts can log in with email and password.",
      });
    }

    if (result.mfaRequired) {
      await createAuditLog({
        actorId: result.user.id,
        action: "LOGIN_MFA_CHALLENGE_ISSUED",
        entityType: "User",
        entityId: result.user.id,
        ipAddress: req.ip,
      });

      return res.status(200).json({
        success: true,
        message: "MFA verification required",
        ...result,
      });
    }

    await createAuditLog({
      actorId: result.user.id,
      action: "PARENT_LOGIN",
      entityType: "User",
      entityId: result.user.id,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "Login successful",
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Verify MFA Login ==========
export const verifyMfaLogin = async (req, res, next) => {
  try {
    const { challengeToken, token } = req.body;

    const result = await verifyLoginMfa(challengeToken, token, req);

    if (result.user?.role && result.user.role !== "PARENT") {
      return res.status(403).json({
        success: false,
        message: "Only parent accounts can complete MFA login.",
      });
    }

    await createAuditLog({
      actorId: result.user.id,
      action: "PARENT_LOGIN_MFA_VERIFIED",
      entityType: "User",
      entityId: result.user.id,
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: "MFA verification successful",
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== Refresh Access Token ==========
export const refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    const result = await refreshUserToken(refreshToken, req);

    return res.status(200).json({
      success: true,
      message: "Token refreshed successfully",
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

// ========== User Logout ==========
export const logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    await logoutUser(refreshToken);

    return res.status(200).json({
      success: true,
      message: "Logout successful",
    });
  } catch (error) {
    next(error);
  }
};

// ========== Get Authenticated User Profile ==========
export const getCurrentUser = async (req, res) => {
  return res.status(200).json({
    success: true,
    user: req.user,
  });
};
