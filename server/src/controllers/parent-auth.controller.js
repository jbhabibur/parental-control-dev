import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";
import redisClient from "../config/redis.js";
import { sendOtpEmail } from "../utils/mailer.js";
import { verifyAndLockDeviceRole } from "../utils/device-guard.util.js";
import { getIO } from "../config/socket.js";

// ==========================================
// HELPERS
// ==========================================

// Validate password (min 8 chars + at least 2 of: letters, numbers, symbols)
const isValidPassword = (password) => {
  if (!password || password.length < 8) return false;

  const hasLetter = /[a-zA-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSymbol = /[^a-zA-Z0-9]/.test(password);

  const criteriaMet = [hasLetter, hasNumber, hasSymbol].filter(Boolean).length;
  return criteriaMet >= 2;
};

// Generate JWT Token bound to a single active session id
const generateToken = (parentId, sessionId) => {
  return jwt.sign(
    { id: parentId, role: "PARENT", sid: sessionId },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "30d",
    },
  );
};

// Activate a single parent session and immediately revoke any older connected device
const activateSingleParentSession = async (req, parentId) => {
  const sessionId = crypto.randomUUID();
  await prisma.parent.update({
    where: { id: parentId },
    data: { activeSessionId: sessionId },
  });

  try {
    const io = req.app?.get("io") || getIO();
    if (io) {
      io.to(`parent:${parentId}`).emit("parent:session_revoked", {
        activeSessionId: sessionId,
        message: "Signed in from another device. Your session has ended.",
      });
      io.to(`parent_${parentId}`).emit("parent:session_revoked", {
        activeSessionId: sessionId,
        message: "Signed in from another device. Your session has ended.",
      });

      const sockets = await io.in(`parent:${parentId}`).fetchSockets();
      for (const s of sockets) {
        if (s.data?.sessionId !== sessionId) {
          setTimeout(() => s.disconnect(true), 150);
        }
      }
    }
  } catch {
    // Non-fatal if socket server is unavailable during auth
  }

  return sessionId;
};

// Generate 6-digit numeric OTP
const generateSixDigitOtp = () => {
  return crypto.randomInt(100000, 999999).toString();
};

// ==========================================
// CONTROLLERS
// ==========================================

// @desc    Step 1: Validate Sign-Up, store pending data in Redis & send Email OTP
// @route   POST /api/parent-auth/signup
export const registerParent = async (req, res, next) => {
  try {
    const { email, password, confirmPassword, hardwareId, deviceModel } =
      req.body;

    // 1. Validate required fields
    if (!email || !password || !confirmPassword || !hardwareId) {
      return res.status(400).json({
        success: false,
        message:
          "Email, password, confirm password, and device hardwareId are required.",
      });
    }

    // 2. Validate password match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Passwords do not match.",
      });
    }

    // 3. Enforce UI password complexity rule
    if (!isValidPassword(password)) {
      return res.status(400).json({
        success: false,
        message:
          "Password must be at least 8 characters and contain at least two of: Letters, Numbers, and Symbols.",
      });
    }

    // 4. Check if email is already registered in PostgreSQL
    const normalizedEmail = email.toLowerCase().trim();
    const existingParent = await prisma.parent.findUnique({
      where: { email: normalizedEmail },
    });

    if (existingParent) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    // 5. Check 1-Device-1-App constraint (ensure device is not locked as CHILD)
    const existingDevice = await prisma.deviceRegistry.findUnique({
      where: { hardwareId },
    });
    if (existingDevice && existingDevice.role === "CHILD") {
      return res.status(403).json({
        success: false,
        message:
          "This physical device is already registered as a Child device.",
      });
    }

    // 6. Rate-limit check: prevent OTP spam within 60 seconds
    const cooldownKey = `otp:cooldown:${normalizedEmail}`;
    const isCoolingDown = await redisClient.get(cooldownKey);
    if (isCoolingDown) {
      return res.status(429).json({
        success: false,
        message: "Please wait 60 seconds before requesting another code.",
      });
    }

    // 7. Hash password, generate OTP & save pending signup payload in Redis
    const otp = generateSixDigitOtp();
    const hashedPassword = await bcrypt.hash(password, 12);
    const ttlSeconds = (Number(process.env.OTP_EXPIRES_MINUTES) || 10) * 60;

    await redisClient.set(
      `otp:signup:${normalizedEmail}`,
      JSON.stringify({
        otp,
        email: normalizedEmail,
        password: hashedPassword,
        hardwareId,
        deviceModel: deviceModel || null,
      }),
      { EX: ttlSeconds },
    );

    await redisClient.set(cooldownKey, "1", { EX: 60 });

    // 8. Send OTP via Email
    try {
      await sendOtpEmail(normalizedEmail, otp);
    } catch (mailErr) {
      await redisClient.del(`otp:signup:${normalizedEmail}`);
      await redisClient.del(cooldownKey);
      console.error("[SIGNUP MAIL ERROR]:", mailErr?.message || mailErr);
      return res.status(502).json({
        success: false,
        message: "Could not send verification email. Please check SMTP configuration or try again.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email.",
      email: normalizedEmail,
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

// @desc    Step 2: Verify Email OTP from Redis & create Parent account in PostgreSQL
// @route   POST /api/parent-auth/verify-otp
export const verifySignupOtp = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const normalizedEmail = String(email || "")
      .toLowerCase()
      .trim();
    const cleanOtp = String(otp || "").trim();

    if (!normalizedEmail || cleanOtp.length !== 6) {
      return res.status(400).json({
        success: false,
        message: "Email and 6-digit verification code are required.",
      });
    }

    // 1. Retrieve pending signup data from Redis
    const redisKey = `otp:signup:${normalizedEmail}`;
    const cachedData = await redisClient.get(redisKey);

    if (!cachedData) {
      return res.status(400).json({
        success: false,
        message: "Verification code has expired or was not requested.",
      });
    }

    const pendingUser = JSON.parse(cachedData);
    if (pendingUser.otp !== cleanOtp) {
      return res.status(400).json({
        success: false,
        message: "Invalid verification code.",
      });
    }

    // 2. Enforce 1-Device-1-App rule (lock physical device as PARENT)
    await verifyAndLockDeviceRole({
      hardwareId: pendingUser.hardwareId,
      requiredRole: "PARENT",
      deviceModel: pendingUser.deviceModel,
    });

    // 3. Create permanent Parent record in PostgreSQL
    const parent = await prisma.parent.create({
      data: {
        email: pendingUser.email,
        password: pendingUser.password,
        authProvider: "LOCAL",
      },
      select: {
        id: true,
        email: true,
        authProvider: true,
        createdAt: true,
        devices: true,
      },
    });

    // 4. Clean up Redis keys
    await redisClient.del(redisKey);
    await redisClient.del(`otp:cooldown:${normalizedEmail}`);

    const sessionId = await activateSingleParentSession(req, parent.id);
    const token = generateToken(parent.id, sessionId);

    return res.status(201).json({
      success: true,
      message: "Account verified and created successfully.",
      token,
      parent,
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

// @desc    Resend 6-digit OTP using existing pending Redis session
// @route   POST /api/parent-auth/resend-otp
export const resendSignupOtp = async (req, res, next) => {
  try {
    const normalizedEmail = String(req.body.email || "")
      .toLowerCase()
      .trim();
    const redisKey = `otp:signup:${normalizedEmail}`;
    const cachedData = await redisClient.get(redisKey);

    if (!cachedData) {
      return res.status(400).json({
        success: false,
        message: "Session expired. Please fill out the sign-up form again.",
      });
    }

    const cooldownKey = `otp:cooldown:${normalizedEmail}`;
    if (await redisClient.get(cooldownKey)) {
      return res.status(429).json({
        success: false,
        message: "Please wait 60 seconds before requesting a new code.",
      });
    }

    const pendingUser = JSON.parse(cachedData);
    const newOtp = generateSixDigitOtp();
    const ttlSeconds = (Number(process.env.OTP_EXPIRES_MINUTES) || 10) * 60;

    pendingUser.otp = newOtp;
    await redisClient.set(redisKey, JSON.stringify(pendingUser), {
      EX: ttlSeconds,
    });
    await redisClient.set(cooldownKey, "1", { EX: 60 });

    await sendOtpEmail(normalizedEmail, newOtp);

    return res.status(200).json({
      success: true,
      message: "A new verification code has been sent to your email.",
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Sign in existing parent
// @route   POST /api/parent-auth/signin
export const loginParent = async (req, res, next) => {
  try {
    const { email, password, hardwareId, deviceModel } = req.body;

    if (!email || !password || !hardwareId) {
      return res.status(400).json({
        success: false,
        message: "Email, password, and device hardwareId are required.",
      });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // 1. Find parent along with all linked child devices
    const parent = await prisma.parent.findUnique({
      where: { email: normalizedEmail },
      include: {
        devices: {
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!parent) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    // 2. Check if account was created via Google Sign-In
    if (!parent.password) {
      return res.status(400).json({
        success: false,
        message:
          "This account uses Google Sign-In. Please continue with Google.",
      });
    }

    // 3. Verify password
    const isMatch = await bcrypt.compare(password, parent.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    // 4. Enforce 1-Device-1-App rule before issuing token
    await verifyAndLockDeviceRole({
      hardwareId,
      requiredRole: "PARENT",
      deviceModel,
    });

    const sessionId = await activateSingleParentSession(req, parent.id);
    const token = generateToken(parent.id, sessionId);
    const { password: _, ...parentData } = parent;

    return res.status(200).json({
      success: true,
      message: "Signed in successfully.",
      token,
      parent: parentData,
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

// @desc    Placeholder controller for future Google Sign-In
// @route   POST /api/parent-auth/google
export const googleAuthParent = async (req, res) => {
  return res.status(501).json({
    success: false,
    message: "Google Sign-In endpoint is reserved and will be enabled soon.",
  });
};
