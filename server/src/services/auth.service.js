import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { verify } from "otplib";
import { OAuth2Client } from "google-auth-library";

import { prisma } from "../config/database.js";
import env from "../config/dotenv.js";
import { decryptMfaSecret } from "../utils/mfa-encryption.js";
import {
  sendVerificationCode,
  verifyVerificationCode,
} from "./verification.service.js";

const googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID);

class AuthError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

const normalizePhone = (phone = "") => phone.replace(/[^\d+]/g, "").trim();

const normalizeTarget = (target, channel) => {
  if (!target || typeof target !== "string") {
    throw new AuthError("Verification target is required", 400);
  }

  if (channel === "email") {
    return target.trim().toLowerCase();
  }

  if (channel === "whatsapp") {
    const cleaned = normalizePhone(target);
    if (!cleaned) {
      throw new AuthError("Valid WhatsApp phone number is required", 400);
    }
    return cleaned;
  }

  throw new AuthError("Channel must be either 'email' or 'whatsapp'", 400);
};

// ========== Generate User Tokens ==========
const generateTokens = async (user, req, db = prisma) => {
  const accessToken = jwt.sign(
    {
      sub: user.id,
      role: user.role,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN },
  );

  const refreshToken = jwt.sign(
    {
      sub: user.id,
      role: user.role,
      tokenType: "refresh",
      jti: crypto.randomUUID(),
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN },
  );

  const decoded = jwt.decode(refreshToken);

  await db.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(decoded.exp * 1000),
      ipAddress: req.ip,
      userAgent: req.get("user-agent"),
    },
  });

  return { accessToken, refreshToken };
};

// ========== Generate MFA Challenge Token ==========
const generateMfaChallenge = async (user, req, db = prisma) => {
  const challengeToken = jwt.sign(
    {
      sub: user.id,
      role: "PARENT",
      tokenType: "mfa_challenge",
      jti: crypto.randomUUID(),
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: "5m" },
  );

  const decoded = jwt.decode(challengeToken);

  await db.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(challengeToken),
      expiresAt: new Date(decoded.exp * 1000),
      ipAddress: req.ip,
      userAgent: req.get("user-agent"),
    },
  });

  return {
    mfaRequired: true,
    challengeToken,
    expiresIn: 300,
  };
};

// ========== Generate Device Tokens ==========
export const generateDeviceTokens = async (device, req, db = prisma) => {
  const accessToken = jwt.sign(
    {
      sub: device.childId,
      role: "CHILD",
      deviceId: device.id,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN },
  );

  const refreshToken = jwt.sign(
    {
      sub: device.childId,
      role: "CHILD",
      deviceId: device.id,
      tokenType: "refresh",
      jti: crypto.randomUUID(),
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN },
  );

  const decoded = jwt.decode(refreshToken);

  await db.refreshToken.create({
    data: {
      userId: device.childId,
      deviceId: device.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(decoded.exp * 1000),
      ipAddress: req.ip,
      userAgent: req.get("user-agent"),
    },
  });

  return {
    accessToken,
    refreshToken,
  };
};

// ========== Parent Registration (Optional Name, Email OR Phone) ==========
export const registerUser = async (data, req) => {
  const name = data.name?.trim() || null;
  const email = data.email?.trim() ? data.email.trim().toLowerCase() : null;
  const phone = data.phone?.trim() ? normalizePhone(data.phone) : null;

  if (!email && !phone) {
    throw new AuthError("Email or phone number is required", 400);
  }

  // Determine default OTP channel based on provided input
  const activeChannel =
    data.channel === "whatsapp" || (!email && phone) ? "whatsapp" : "email";
  const target = activeChannel === "whatsapp" ? phone : email;

  if (!target) {
    throw new AuthError(
      `Valid ${activeChannel === "whatsapp" ? "phone number" : "email"} is required`,
      400,
    );
  }

  const orConditions = [];
  if (email) orConditions.push({ email });
  if (phone) orConditions.push({ phone });

  const existingUser = await prisma.user.findFirst({
    where: {
      OR: orConditions,
    },
  });

  if (existingUser && existingUser.isVerified) {
    throw new AuthError("Email or phone number already registered", 409);
  }

  const passwordHash = await bcrypt.hash(data.password, 12);

  try {
    const user = await prisma.$transaction(async (tx) => {
      // If user registered earlier but never verified OTP, update & resend OTP
      if (existingUser && !existingUser.isVerified) {
        return tx.user.update({
          where: { id: existingUser.id },
          data: {
            name,
            email,
            phone,
            passwordHash,
            status: "PENDING_VERIFICATION",
            isVerified: false,
          },
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            status: true,
            isVerified: true,
            createdAt: true,
          },
        });
      }

      return tx.user.create({
        data: {
          name,
          email,
          phone,
          passwordHash,
          role: "PARENT",
          authProvider: "LOCAL",
          status: "PENDING_VERIFICATION",
          isVerified: false,
        },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          status: true,
          isVerified: true,
          createdAt: true,
        },
      });
    });

    await sendVerificationCode(target, activeChannel);

    return {
      user,
      requiresVerification: true,
      channel: activeChannel,
      target,
      availableChannels: {
        email: Boolean(email),
        whatsapp: Boolean(phone),
      },
    };
  } catch (error) {
    if (error.code === "P2002") {
      throw new AuthError("Email or phone number already registered", 409);
    }

    throw error;
  }
};

// ========== Parent Google Sign-In / Registration ==========
export const authenticateWithGoogle = async (idToken, req) => {
  let payload;

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    throw new AuthError("Invalid or expired Google token", 401);
  }

  if (!payload || !payload.sub || !payload.email) {
    throw new AuthError("Unable to verify Google account details", 400);
  }

  const googleId = payload.sub;
  const email = payload.email.toLowerCase();
  const name = payload.name || null;
  const avatar = payload.picture || null;

  let isNewUser = false;

  let user = await prisma.user.findFirst({
    where: {
      OR: [{ googleId }, { email }],
    },
  });

  if (user && user.role !== "PARENT") {
    throw new AuthError("This account cannot be used as a parent account", 403);
  }

  if (user && (user.status === "SUSPENDED" || user.status === "DELETED")) {
    throw new AuthError("Account is suspended or deleted", 403);
  }

  if (!user) {
    isNewUser = true;
    user = await prisma.user.create({
      data: {
        name,
        email,
        avatar,
        googleId,
        authProvider: "GOOGLE",
        role: "PARENT",
        status: "ACTIVE",
        isVerified: true,
      },
    });
  } else {
    // Link Google ID and auto-activate if previously unverified
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        googleId: user.googleId || googleId,
        name: user.name || name,
        avatar: user.avatar || avatar,
        isVerified: true,
        status: "ACTIVE",
      },
    });
  }

  const tokens = await generateTokens(user, req);

  return {
    isNewUser,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      avatar: user.avatar,
      role: user.role,
    },
    ...tokens,
  };
};

// ========== Request OTP Verification Code ==========
export const requestVerificationCode = async ({ target, channel }) => {
  const normalizedChannel = channel === "whatsapp" ? "whatsapp" : "email";
  const normalizedTarget = normalizeTarget(target, normalizedChannel);

  const user = await prisma.user.findFirst({
    where:
      normalizedChannel === "email"
        ? { email: normalizedTarget, role: "PARENT" }
        : {
            role: "PARENT",
            OR: [
              { phone: normalizedTarget },
              { phone: normalizedTarget.replace(/^\+/, "") },
            ],
          },
    select: {
      id: true,
      email: true,
      status: true,
    },
  });

  if (!user) {
    throw new AuthError(
      "No parent account found for this verification target",
      404,
    );
  }

  if (user.status === "SUSPENDED" || user.status === "DELETED") {
    throw new AuthError("Account is suspended or deleted", 403);
  }

  await sendVerificationCode(normalizedTarget, normalizedChannel);

  return {
    userId: user.id,
    target: normalizedTarget,
    channel: normalizedChannel,
    expiresInMinutes: Number(env.OTP_EXPIRES_MINUTES || 10),
  };
};

// ========== Confirm OTP Verification Code ==========
export const confirmVerificationCode = async ({ target, code }) => {
  if (!target || typeof target !== "string") {
    throw new AuthError("Verification target is required", 400);
  }

  if (!/^\d{6}$/.test(String(code || "").trim())) {
    throw new AuthError("OTP code must be exactly 6 digits", 400);
  }

  const trimmedTarget = target.trim();
  const isEmail = trimmedTarget.includes("@");
  const normalizedTarget = isEmail
    ? trimmedTarget.toLowerCase()
    : normalizePhone(trimmedTarget);

  const isValid = await verifyVerificationCode(
    normalizedTarget,
    String(code).trim(),
  );

  if (!isValid) {
    throw new AuthError("Invalid or expired verification code", 400);
  }

  const existingUser = await prisma.user.findFirst({
    where: isEmail
      ? { email: normalizedTarget, role: "PARENT" }
      : {
          role: "PARENT",
          OR: [
            { phone: normalizedTarget },
            { phone: normalizedTarget.replace(/^\+/, "") },
          ],
        },
    select: {
      id: true,
      status: true,
    },
  });

  if (!existingUser) {
    throw new AuthError("Parent user not found", 404);
  }

  if (
    existingUser.status === "SUSPENDED" ||
    existingUser.status === "DELETED"
  ) {
    throw new AuthError("Account cannot be verified", 403);
  }

  // Activate Parent account once OTP is verified
  const user = await prisma.user.update({
    where: { id: existingUser.id },
    data: {
      isVerified: true,
      status: "ACTIVE",
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      status: true,
      isVerified: true,
    },
  });

  return {
    user,
  };
};

// ========== Parent Login Only (Supports Email OR Phone) ==========
export const loginUser = async (data, req) => {
  const rawIdentifier =
    data.identifier?.trim() || data.email?.trim() || data.phone?.trim();

  if (!rawIdentifier) {
    throw new AuthError("Email or phone number is required", 400);
  }

  const isEmail = rawIdentifier.includes("@");
  const normalizedIdentifier = isEmail
    ? rawIdentifier.toLowerCase()
    : normalizePhone(rawIdentifier);

  const user = await prisma.user.findFirst({
    where: isEmail
      ? { email: normalizedIdentifier, role: "PARENT" }
      : {
          role: "PARENT",
          OR: [
            { phone: normalizedIdentifier },
            { phone: normalizedIdentifier.replace(/^\+/, "") },
          ],
        },
    include: {
      mfa: true,
    },
  });

  if (!user || !user.passwordHash || user.role !== "PARENT") {
    throw new AuthError("Invalid credentials", 401);
  }

  const passwordMatch = await bcrypt.compare(data.password, user.passwordHash);

  if (!passwordMatch) {
    throw new AuthError("Invalid credentials", 401);
  }

  if (!user.isVerified || user.status === "PENDING_VERIFICATION") {
    throw new AuthError(
      "Please verify your account via OTP before logging in",
      403,
    );
  }

  if (user.status !== "ACTIVE") {
    throw new AuthError("Account is not active", 403);
  }

  // ========== Parent MFA Verification Required ==========
  if (user.mfa?.enabled) {
    if (!user.mfa.secretEncrypted) {
      throw new AuthError("MFA configuration is invalid", 401);
    }

    const challenge = await generateMfaChallenge(user, req);

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      ...challenge,
    };
  }

  const tokens = await generateTokens(user, req);

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
    ...tokens,
  };
};

// ========== Verify MFA Login ==========
export const verifyLoginMfa = async (challengeToken, token, req) => {
  if (!/^\d{6}$/.test(token)) {
    throw new AuthError("OTP must be exactly 6 digits", 400);
  }

  let decoded;

  try {
    decoded = jwt.verify(challengeToken, env.JWT_REFRESH_SECRET);
  } catch {
    throw new AuthError("Invalid or expired MFA challenge token", 401);
  }

  if (
    decoded.tokenType !== "mfa_challenge" ||
    decoded.role !== "PARENT" ||
    !decoded.sub
  ) {
    throw new AuthError("Invalid MFA challenge token", 401);
  }

  const challengeHash = hashToken(challengeToken);

  const storedChallenge = await prisma.refreshToken.findUnique({
    where: { tokenHash: challengeHash },
    include: {
      user: {
        include: {
          mfa: true,
        },
      },
    },
  });

  if (
    !storedChallenge ||
    storedChallenge.revokedAt ||
    storedChallenge.expiresAt <= new Date() ||
    storedChallenge.userId !== decoded.sub ||
    storedChallenge.user.status !== "ACTIVE" ||
    storedChallenge.user.role !== "PARENT" ||
    !storedChallenge.user.mfa?.enabled ||
    !storedChallenge.user.mfa.secretEncrypted
  ) {
    throw new AuthError("MFA challenge is invalid or expired", 401);
  }

  const secret = decryptMfaSecret(storedChallenge.user.mfa.secretEncrypted);

  const result = await verify({
    secret,
    token,
    algorithm: "sha1",
    digits: 6,
    period: 30,
    epochTolerance: 30,
  });

  if (!result.valid) {
    throw new AuthError("Invalid or expired OTP", 401);
  }

  // ========== Consume MFA Challenge Once ==========
  try {
    return await prisma.$transaction(async (tx) => {
      const consumed = await tx.refreshToken.updateMany({
        where: {
          id: storedChallenge.id,
          revokedAt: null,
          expiresAt: {
            gt: new Date(),
          },
        },
        data: {
          revokedAt: new Date(),
        },
      });

      if (consumed.count !== 1) {
        throw new AuthError("MFA challenge has already been used", 401);
      }

      const tokens = await generateTokens(storedChallenge.user, req, tx);

      return {
        user: {
          id: storedChallenge.user.id,
          name: storedChallenge.user.name,
          email: storedChallenge.user.email,
          phone: storedChallenge.user.phone,
          role: storedChallenge.user.role,
        },
        ...tokens,
      };
    });
  } catch (error) {
    if (error instanceof AuthError) {
      throw error;
    }

    throw error;
  }
};

// ========== Refresh and Rotate Tokens ==========
export const refreshUserToken = async (token, req) => {
  let decoded;

  try {
    decoded = jwt.verify(token, env.JWT_REFRESH_SECRET);
  } catch {
    throw new AuthError("Invalid or expired refresh token", 401);
  }

  if (decoded.tokenType !== "refresh") {
    throw new AuthError("Invalid refresh token", 401);
  }

  const tokenHash = hashToken(token);

  try {
    return await prisma.$transaction(async (tx) => {
      const storedToken = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !storedToken ||
        storedToken.revokedAt ||
        storedToken.expiresAt <= new Date() ||
        storedToken.user.status !== "ACTIVE"
      ) {
        throw new AuthError("Refresh token is invalid or expired", 401);
      }

      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: storedToken.id,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      if (revoked.count !== 1) {
        throw new AuthError("Refresh token already used", 401);
      }

      return generateTokens(storedToken.user, req, tx);
    });
  } catch (error) {
    if (error instanceof AuthError) throw error;

    throw new AuthError("Invalid or expired refresh token", 401);
  }
};

// ========== Logout ==========
export const logoutUser = async (token) => {
  await prisma.refreshToken.updateMany({
    where: {
      tokenHash: hashToken(token),
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
};

// ========== Device Refresh and Rotate Tokens ==========
export const refreshDeviceToken = async (token, req) => {
  let decoded;

  try {
    decoded = jwt.verify(token, env.JWT_REFRESH_SECRET);
  } catch {
    throw new AuthError("Invalid or expired device refresh token", 401);
  }

  if (
    decoded.tokenType !== "refresh" ||
    decoded.role !== "CHILD" ||
    !decoded.deviceId
  ) {
    throw new AuthError("Invalid device refresh token", 401);
  }

  const tokenHash = hashToken(token);

  try {
    return await prisma.$transaction(async (tx) => {
      const storedToken = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: true,
          device: true,
        },
      });

      if (
        !storedToken ||
        storedToken.revokedAt ||
        storedToken.expiresAt <= new Date() ||
        !storedToken.device ||
        storedToken.deviceId !== decoded.deviceId ||
        storedToken.userId !== decoded.sub ||
        storedToken.device.childId !== storedToken.userId ||
        storedToken.user.status !== "ACTIVE" ||
        storedToken.user.role !== "CHILD" ||
        storedToken.device.status !== "ACTIVE"
      ) {
        throw new AuthError("Device refresh token is invalid or expired", 401);
      }

      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: storedToken.id,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      if (revoked.count !== 1) {
        throw new AuthError("Device refresh token already used", 401);
      }

      return generateDeviceTokens(storedToken.device, req, tx);
    });
  } catch (error) {
    if (error instanceof AuthError) {
      throw error;
    }

    throw new AuthError("Invalid or expired device refresh token", 401);
  }
};

// ========== Device Logout ==========
export const logoutDevice = async (token) => {
  let decoded;

  try {
    decoded = jwt.verify(token, env.JWT_REFRESH_SECRET);
  } catch {
    throw new AuthError("Invalid or expired device refresh token", 401);
  }

  if (
    decoded.tokenType !== "refresh" ||
    decoded.role !== "CHILD" ||
    !decoded.deviceId
  ) {
    throw new AuthError("Invalid device refresh token", 401);
  }

  const tokenHash = hashToken(token);

  const storedToken = await prisma.refreshToken.findUnique({
    where: { tokenHash },
  });

  if (
    !storedToken ||
    storedToken.deviceId !== decoded.deviceId ||
    storedToken.userId !== decoded.sub ||
    storedToken.revokedAt
  ) {
    throw new AuthError("Device refresh token is invalid", 401);
  }

  await prisma.refreshToken.update({
    where: { id: storedToken.id },
    data: {
      revokedAt: new Date(),
    },
  });
};
