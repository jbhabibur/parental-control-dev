
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import { prisma } from "../config/database.js";
import { env } from "../config/dotenv.js";

import {
  getRedisOrMemory,
  setRedisOrMemory,
  delRedisOrMemory,
} from "../config/redis.js";

import { sendOtpEmail } from "../utils/mailer.js";
import { verifyAndLockDeviceRole } from "../utils/device-guard.util.js";

// ==========================================
// HELPERS
// ==========================================

// Validate password:
// Minimum 8 characters and at least 2 of:
// Letters, Numbers, Symbols
const isValidPassword = (password) => {
  if (typeof password !== "string" || password.length < 8) {
    return false;
  }

  const hasLetter = /[a-zA-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSymbol = /[^a-zA-Z0-9]/.test(password);

  const criteriaMet = [
    hasLetter,
    hasNumber,
    hasSymbol,
  ].filter(Boolean).length;

  return criteriaMet >= 2;
};

// Generate JWT Token
const generateToken = (parentId, sessionId) => {
  return jwt.sign(
    {
      id: parentId,
      role: "PARENT",
      sid: sessionId,
    },
    env.JWT_SECRET,
    {
      expiresIn: env.JWT_EXPIRES_IN || "30d",
    }
  );
};

// Generate 6-digit numeric OTP
const generateSixDigitOtp = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

// Ensure device is NOT already registered as CHILD
const assertDeviceCanActAsParent = async (hardwareId) => {
  const existingDevice = await prisma.deviceRegistry.findUnique({
    where: { hardwareId },
  });

  if (existingDevice && existingDevice.role === "CHILD") {
    const error = new Error(
      "This physical device is already registered as a Child device and cannot be used for a Parent account."
    );

    error.statusCode = 403;
    throw error;
  }

  const existingChildRecord = await prisma.childDevice.findUnique({
    where: { hardwareId },
    select: { id: true },
  });

  if (existingChildRecord) {
    const error = new Error(
      "This physical device is bound as a Child device and cannot be used as a Parent device."
    );

    error.statusCode = 403;
    throw error;
  }
};

// Persist each login independently so the mobile app and web dashboard can coexist.
const activateParentSession = async (
  parentId,
  hardwareId,
  deviceModel,
  fcmToken = null,
) => {
  const sessionId = crypto.randomUUID();

  await prisma.$transaction(async (tx) => {
    if (fcmToken) {
      await tx.parent.updateMany({
        where: {
          fcmToken,
          id: { not: parentId },
        },
        data: {
          fcmToken: null,
        },
      });

      await tx.childDevice.updateMany({
        where: { fcmToken },
        data: { fcmToken: null },
      });
    }

    await tx.parent.update({
      where: { id: parentId },
      data: {
        activeSessionId: sessionId,
        activeDeviceId: hardwareId || null,
        lastLoginAt: new Date(),
        ...(fcmToken ? { fcmToken } : {}),
      },
    });

    await tx.parentSession.create({
      data: { sessionId, parentId },
    });

    if (hardwareId) {
      await tx.parentDevice.upsert({
        where: {
          parentId_hardwareId: { parentId, hardwareId },
        },
        update: { deviceModel: deviceModel || null },
        create: {
          parentId,
          hardwareId,
          deviceModel: deviceModel || null,
        },
      });
    }
  });

  return sessionId;
};

// ==========================================
// CONTROLLERS
// ==========================================

// ==========================================
// REGISTER PARENT
// POST /api/parent-auth/signup
// ==========================================

export const registerParent = async (req, res, next) => {
  try {
    const {
      email,
      password,
      confirmPassword,
      hardwareId,
      deviceModel,
      name,
    } = req.body;

    // 1. Validate required fields
    if (
      !email ||
      !password ||
      !confirmPassword
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Email, password, and confirm password are required.",
      });
    }

    // 2. Normalize values
    const normalizedEmail = String(email).toLowerCase().trim();
    const normalizedHardwareId = hardwareId
      ? String(hardwareId).trim()
      : null;

    if (
      normalizedEmail.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    // 3. Check device eligibility
    if (normalizedHardwareId) {
      await assertDeviceCanActAsParent(normalizedHardwareId);
    }

    // 4. Password match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Passwords do not match.",
      });
    }

    // 5. Password complexity
    if (!isValidPassword(password)) {
      return res.status(400).json({
        success: false,
        message:
          "Password must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.",
      });
    }

    // 6. Check existing parent
    const existingParent = await prisma.parent.findUnique({
      where: {
        email: normalizedEmail,
      },
    });

    if (existingParent) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    // 7. OTP cooldown
    const cooldownKey = `otp:cooldown:${normalizedEmail}`;

    const isCoolingDown = await getRedisOrMemory(cooldownKey);

    if (isCoolingDown) {
      return res.status(429).json({
        success: false,
        message:
          "Please wait 60 seconds before requesting another code.",
      });
    }

    // 8. Generate OTP and hash password
    const otp = generateSixDigitOtp();

    const hashedPassword = await bcrypt.hash(password, 12);

    const ttlSeconds = env.OTP_EXPIRES_MINUTES * 60;

    const redisKey = `otp:signup:${normalizedEmail}`;

    // 9. Save pending signup information
    await setRedisOrMemory(
      redisKey,
      JSON.stringify({
        otp,
        email: normalizedEmail,
        name: name ? String(name).trim() : null,
        password: hashedPassword,
        hardwareId: normalizedHardwareId,
        deviceModel: deviceModel || null,
      }),
      ttlSeconds
    );

    await setRedisOrMemory(cooldownKey, "1", 60);

    // 10. Send OTP email
    let emailSent = false;
    try {
      await sendOtpEmail(normalizedEmail, otp);
      emailSent = true;

      console.log("[PARENT SIGNUP OTP SENT]", {
        email: normalizedEmail,
      });
    } catch (mailErr) {
      const diagnosticCode =
        typeof mailErr?.code === "string"
          ? mailErr.code
          : typeof mailErr?.responseCode === "number"
            ? `SMTP_${mailErr.responseCode}`
            : "SMTP_SEND_FAILED";

      console.error("[SIGNUP SMTP ERROR]", {
        code: mailErr.code,
        command: mailErr.command,
        response: mailErr.response,
        message: mailErr.message,
      });

      if (env.NODE_ENV !== "development") {
        await delRedisOrMemory(redisKey);
        await delRedisOrMemory(cooldownKey);

        return res.status(502).json({
          success: false,
          message:
            `Could not send verification email [${diagnosticCode}]. Please check SMTP configuration or try again.`,
        });
      }
    }

    const response = {
      success: true,
      message: emailSent
        ? "Verification code sent to your email."
        : "Email delivery failed. Use the development OTP shown in the app.",
      email: normalizedEmail,
    };

    if (env.NODE_ENV === "development") {
      response.devOtp = otp;
    }

    return res.status(200).json(response);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};

// ==========================================
// VERIFY SIGNUP OTP
// POST /api/parent-auth/verify-otp
// ==========================================

export const verifySignupOtp = async (req, res, next) => {
  try {
    const { email, otp, fcmToken } = req.body;

    const normalizedEmail = String(email || "")
      .toLowerCase()
      .trim();

    const cleanOtp = String(otp || "").trim();

    // 1. Validate input
    if (
      !normalizedEmail ||
      !/^\d{6}$/.test(cleanOtp)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Email and 6-digit verification code are required.",
      });
    }

    // 2. Retrieve pending signup data
    const redisKey = `otp:signup:${normalizedEmail}`;

    const cachedData = await getRedisOrMemory(redisKey);

    if (!cachedData) {
      return res.status(400).json({
        success: false,
        message:
          "Verification code has expired or was not requested.",
      });
    }

    let pendingUser;

    try {
      pendingUser = JSON.parse(cachedData);
    } catch {
      await delRedisOrMemory(redisKey);

      return res.status(400).json({
        success: false,
        message: "Invalid verification session. Please sign up again.",
      });
    }

    // 3. Verify OTP
    if (pendingUser.otp !== cleanOtp) {
      return res.status(400).json({
        success: false,
        message: "Invalid verification code.",
      });
    }

    // 4. Recheck device
    if (pendingUser.hardwareId) {
      await assertDeviceCanActAsParent(pendingUser.hardwareId);
      await verifyAndLockDeviceRole({
        hardwareId: pendingUser.hardwareId,
        requiredRole: "PARENT",
        deviceModel: pendingUser.deviceModel,
      });
    }

    // 5. Create parent account
    const parent = await prisma.parent.create({
      data: {
        email: pendingUser.email,
        name: pendingUser.name || null,
        password: pendingUser.password,
        authProvider: "LOCAL",
      },
      select: {
        id: true,
        email: true,
        name: true,
        authProvider: true,
        createdAt: true,
        devices: true,
      },
    });

    // 6. Clear pending OTP data
    await delRedisOrMemory(redisKey);

    await delRedisOrMemory(
      `otp:cooldown:${normalizedEmail}`
    );

    // 7. Activate parent session
    const sessionId = await activateParentSession(
      parent.id,
      pendingUser.hardwareId,
      pendingUser.deviceModel,
      fcmToken || null
    );

    // 8. Generate JWT
    const token = generateToken(parent.id, sessionId);

    return res.status(201).json({
      success: true,
      message: "Account verified and created successfully.",
      token,
      sessionId,
      parent: {
        ...parent,
        activeDeviceId: pendingUser.hardwareId,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};

// ==========================================
// RESEND OTP
// Existing endpoint retained
// ==========================================

export const resendSignupOtp = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || "")
      .toLowerCase()
      .trim();

    const redisKey = `otp:signup:${normalizedEmail}`;

    const cachedData = await getRedisOrMemory(redisKey);

    if (!cachedData) {
      return res.status(400).json({
        success: false,
        message:
          "Session expired. Please fill out the sign-up form again.",
      });
    }

    const cooldownKey = `otp:cooldown:${normalizedEmail}`;

    if (await getRedisOrMemory(cooldownKey)) {
      return res.status(429).json({
        success: false,
        message:
          "Please wait 60 seconds before requesting a new code.",
      });
    }

    const pendingUser = JSON.parse(cachedData);

    const newOtp = generateSixDigitOtp();

    const ttlSeconds = env.OTP_EXPIRES_MINUTES * 60;

    pendingUser.otp = newOtp;

    await setRedisOrMemory(
      redisKey,
      JSON.stringify(pendingUser),
      ttlSeconds
    );

    await setRedisOrMemory(cooldownKey, "1", 60);

    let emailSent = false;
    try {
      await sendOtpEmail(normalizedEmail, newOtp);
      emailSent = true;
    } catch (mailErr) {
      if (env.NODE_ENV !== "development") {
        throw mailErr;
      }

      console.error("[SIGNUP OTP RESEND SMTP ERROR]", {
        code: mailErr.code,
        command: mailErr.command,
        response: mailErr.response,
        message: mailErr.message,
      });
    }

    const response = {
      success: true,
      message: emailSent
        ? "A new verification code has been sent to your email."
        : "Email delivery failed. Use the development OTP shown in the app.",
    };

    if (env.NODE_ENV === "development") {
      response.devOtp = newOtp;
    }

    return res.status(200).json(response);
  } catch (error) {
    next(error);
  }
};

// ==========================================
// LOGIN PARENT
// POST /api/parent-auth/signin
// ==========================================

export const loginParent = async (req, res, next) => {
  try {
    const {
      email,
      password,
      hardwareId,
      deviceModel,
      fcmToken,
    } = req.body;

    // 1. Validate required fields
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
    }

    const normalizedEmail = String(email)
      .toLowerCase()
      .trim();
    const normalizedHardwareId = hardwareId
      ? String(hardwareId).trim()
      : null;

    // Web logins have no physical mobile device to lock.
    if (normalizedHardwareId) {
      await assertDeviceCanActAsParent(normalizedHardwareId);
    }

    // 3. Find parent
    const parent = await prisma.parent.findUnique({
      where: {
        email: normalizedEmail,
      },
      include: {
        devices: {
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });

    if (!parent) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    // 4. Google account check
    if (!parent.password) {
      return res.status(400).json({
        success: false,
        message:
          "This account uses Google Sign-In. Please continue with Google.",
      });
    }

    // 5. Verify password
    const isMatch = await bcrypt.compare(
      password,
      parent.password
    );

    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    // 6. Lock device role
    if (normalizedHardwareId) {
      await verifyAndLockDeviceRole({
        hardwareId: normalizedHardwareId,
        requiredRole: "PARENT",
        deviceModel,
      });
    }

    // 7. Activate an independent session for this platform/device.
    const sessionId = await activateParentSession(
      parent.id,
      normalizedHardwareId,
      deviceModel,
      fcmToken || null
    );

    // 8. Generate JWT
    const token = generateToken(parent.id, sessionId);

    // Never return password hash
    const { password: _, ...parentData } = parent;

    return res.status(200).json({
      success: true,
      message: "Signed in successfully.",
      token,
      sessionId,
      parent: {
        ...parentData,
        activeSessionId: sessionId,
        activeDeviceId: normalizedHardwareId,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};

// ==========================================
// SIGNOUT PARENT
// POST /api/parent-auth/signout
// ==========================================

export const signoutParent = async (req, res, next) => {
  try {
    await prisma.parentSession.updateMany({
      where: {
        parentId: req.parent.id,
        sessionId: req.sessionId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    await prisma.parent.updateMany({
      where: {
        id: req.parent.id,
        activeSessionId: req.sessionId,
      },
      data: {
        activeSessionId: null,
        activeDeviceId: null,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Signed out successfully.",
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// GOOGLE AUTH PLACEHOLDER
// POST /api/parent-auth/google
// ==========================================

export const googleAuthParent = async (req, res) => {
  return res.status(501).json({
    success: false,
    message:
      "Google Sign-In endpoint is reserved and will be enabled soon.",
  });
};
