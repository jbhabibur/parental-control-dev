import crypto from "node:crypto";
import nodemailer from "nodemailer";
import Redis from "ioredis";
import env from "../config/dotenv.js";

class VerificationError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.name = "VerificationError";
        this.statusCode = statusCode;
    }
}

const redisUrl = env.REDIS_URL || "redis://localhost:6379";
const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
});

redis.on("error", (err) => {
    console.error("Verification Redis error:", err);
});

const getOtpExpiresMinutes = () => {
    const parsed = Number(env.OTP_EXPIRES_MINUTES);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
};

const buildOtpKey = (target) => `otp:verification:${target}`;

const generateSixDigitOtp = () => {
    return String(crypto.randomInt(100000, 999999));
};

const createMailTransporter = () => {
    const port = Number(env.SMTP_PORT) || 587;
    const secure =
        String(env.SMTP_SECURE || "").toLowerCase() === "true" || port === 465;

    return nodemailer.createTransport({
        host: env.SMTP_HOST,
        port,
        secure,
        auth: {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
        },
    });
};

const sendEmailOtp = async (email, code, expiresInMinutes) => {
    if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) {
        throw new VerificationError(
            "SMTP configuration is incomplete on the server",
            500,
        );
    }

    const transporter = createMailTransporter();
    const fromAddress = env.EMAIL_FROM || env.SMTP_USER;

    await transporter.sendMail({
        from: fromAddress,
        to: email,
        subject: "Your Verification Code (OTP)",
        text: `Your verification code is ${code}. It will expire in ${expiresInMinutes} minutes.`,
        html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Account Verification</h2>
        <p>Your 6-digit verification code is:</p>
        <p style="font-size: 24px; font-weight: bold; letter-spacing: 4px;">${code}</p>
        <p>This code will expire in <strong>${expiresInMinutes} minutes</strong>.</p>
      </div>
    `,
    });
};

const sendWhatsAppOtp = async (phone, code, expiresInMinutes) => {
    const apiVersion = env.WHATSAPP_API_VERSION || "v25.0";
    const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
    const accessToken = env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !accessToken) {
        throw new VerificationError(
            "WhatsApp Cloud API configuration is incomplete on the server",
            500,
        );
    }

    // Meta Cloud API expects digits without '+'
    const recipient = String(phone).replace(/[^\d]/g, "");
    if (!recipient) {
        throw new VerificationError("Invalid WhatsApp phone number", 400);
    }

    const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

    const payload = env.WHATSAPP_OTP_TEMPLATE
        ? {
            messaging_product: "whatsapp",
            to: recipient,
            type: "template",
            template: {
                name: env.WHATSAPP_OTP_TEMPLATE,
                language: {
                    code: env.WHATSAPP_OTP_LANG || "en_US",
                },
                components: [
                    {
                        type: "body",
                        parameters: [
                            {
                                type: "text",
                                text: code,
                            },
                        ],
                    },
                ],
            },
        }
        : {
            messaging_product: "whatsapp",
            to: recipient,
            type: "text",
            text: {
                preview_url: false,
                body: `Your verification code is ${code}. It will expire in ${expiresInMinutes} minutes.`,
            },
        };

    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const metaMessage =
            errorData?.error?.message || "Failed to send WhatsApp verification code";
        throw new VerificationError(metaMessage, response.status || 502);
    }
};

// ========== Send Verification Code (Email / WhatsApp) ==========
export const sendVerificationCode = async (target, channel = "email") => {
    if (!target || typeof target !== "string") {
        throw new VerificationError("Verification target is required", 400);
    }

    const normalizedChannel = channel === "whatsapp" ? "whatsapp" : "email";
    const normalizedTarget =
        normalizedChannel === "email"
            ? target.trim().toLowerCase()
            : target.replace(/[^\d+]/g, "").trim();

    if (!normalizedTarget) {
        throw new VerificationError("Valid verification target is required", 400);
    }

    const code = generateSixDigitOtp();
    const expiresInMinutes = getOtpExpiresMinutes();
    const ttlSeconds = expiresInMinutes * 60;

    if (normalizedChannel === "whatsapp") {
        await sendWhatsAppOtp(normalizedTarget, code, expiresInMinutes);
    } else {
        await sendEmailOtp(normalizedTarget, code, expiresInMinutes);
    }

    await redis.set(buildOtpKey(normalizedTarget), code, "EX", ttlSeconds);

    return {
        target: normalizedTarget,
        channel: normalizedChannel,
        expiresInMinutes,
    };
};

// ========== Verify OTP Code from Redis ==========
export const verifyVerificationCode = async (target, code) => {
    if (!target || typeof target !== "string") {
        return false;
    }

    const cleanCode = String(code || "").trim();
    if (!/^\d{6}$/.test(cleanCode)) {
        return false;
    }

    const trimmedTarget = target.trim();
    const normalizedTarget = trimmedTarget.includes("@")
        ? trimmedTarget.toLowerCase()
        : trimmedTarget.replace(/[^\d+]/g, "");

    const key = buildOtpKey(normalizedTarget);
    const storedCode = await redis.get(key);

    if (!storedCode) {
        return false;
    }

    const a = Buffer.from(storedCode, "utf8");
    const b = Buffer.from(cleanCode, "utf8");

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return false;
    }

    await redis.del(key);
    return true;
};