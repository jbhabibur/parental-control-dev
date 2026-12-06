import fs from "fs";
import https from "https";
import jwt from "jsonwebtoken";
import { prisma } from "../config/database.js";

/**
 * Firebase Cloud Messaging (HTTP v1) helper for chat heads-up notifications.
 *
 * Configure ONE of these in server/.env:
 *   FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json
 *   FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
 *
 * When not configured, push is silently skipped (socket real-time still works).
 */

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

let cachedServiceAccount;
let cachedAccessToken = null;
let cachedAccessTokenExpiresAt = 0;
let warnedMissingConfig = false;

const loadServiceAccount = () => {
    if (cachedServiceAccount !== undefined) return cachedServiceAccount;
    cachedServiceAccount = null;

    try {
        const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        const filePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
        let parsed = null;

        if (rawJson && rawJson.trim()) {
            parsed = JSON.parse(rawJson);
        } else if (filePath && fs.existsSync(filePath)) {
            parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        }

        if (parsed?.client_email && parsed?.private_key && parsed?.project_id) {
            parsed.private_key = String(parsed.private_key).replace(/\\n/g, "\n");
            cachedServiceAccount = parsed;
        }
    } catch (err) {
        console.warn("[PUSH] Invalid Firebase service account config:", err.message);
    }

    if (!cachedServiceAccount && !warnedMissingConfig) {
        warnedMissingConfig = true;
        console.warn(
            "[PUSH] Firebase not configured (FIREBASE_SERVICE_ACCOUNT_PATH / _JSON). Chat push notifications disabled.",
        );
    }
    return cachedServiceAccount;
};

const httpsRequest = (url, { method = "POST", headers = {}, body = "" } = {}) =>
    new Promise((resolve, reject) => {
        const req = https.request(
            url,
            {
                method,
                headers: {
                    ...headers,
                    "Content-Length": Buffer.byteLength(body),
                },
                timeout: 10000,
            },
            (res) => {
                let raw = "";
                res.on("data", (chunk) => {
                    raw += chunk;
                });
                res.on("end", () => {
                    let data = null;
                    try {
                        data = raw ? JSON.parse(raw) : null;
                    } catch {
                        data = raw;
                    }
                    resolve({ status: res.statusCode || 0, data });
                });
            },
        );
        req.on("timeout", () => req.destroy(new Error("Request timed out")));
        req.on("error", reject);
        req.write(body);
        req.end();
    });

const getAccessToken = async (serviceAccount) => {
    if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
        return cachedAccessToken;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const assertion = jwt.sign(
        {
            iss: serviceAccount.client_email,
            scope: FCM_SCOPE,
            aud: GOOGLE_TOKEN_URL,
            iat: nowSec,
            exp: nowSec + 3600,
        },
        serviceAccount.private_key,
        { algorithm: "RS256" },
    );

    const body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
    }).toString();

    const res = await httpsRequest(GOOGLE_TOKEN_URL, {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
    });

    if (res.status !== 200 || !res.data?.access_token) {
        throw new Error(`OAuth token request failed (${res.status})`);
    }

    cachedAccessToken = res.data.access_token;
    cachedAccessTokenExpiresAt = Date.now() + (Number(res.data.expires_in) || 3600) * 1000;
    return cachedAccessToken;
};

const isInvalidTokenResponse = (res) => {
    if (res.status === 404) return true;
    const details = res.data?.error?.details;
    if (Array.isArray(details)) {
        return details.some((d) => d?.errorCode === "UNREGISTERED" || d?.errorCode === "INVALID_ARGUMENT");
    }
    return false;
};

/**
 * Sends a high-priority FCM message with both `notification` (so OEMs like
 * Xiaomi/MIUI still show a heads-up banner when the app is killed) and `data`
 * (so foreground/tapped intents carry childDeviceId & messageId).
 */
const sendDataPush = async (token, { title, body, channelId, data }) => {
    const serviceAccount = loadServiceAccount();
    if (!serviceAccount || !token) return { sent: false, invalidToken: false };

    const accessToken = await getAccessToken(serviceAccount);
    const stringData = Object.fromEntries(
        Object.entries(data)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => [k, String(v)]),
    );

    const res = await httpsRequest(
        `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
        {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                message: {
                    token,
                    notification: {
                        title,
                        body,
                    },
                    data: stringData,
                    android: {
                        priority: "HIGH",
                        ttl: "86400s",
                        notification: {
                            channel_id: channelId,
                            sound: "default",
                            notification_priority: "PRIORITY_MAX",
                            visibility: "PUBLIC",
                        },
                    },
                },
            }),
        },
    );

    if (res.status >= 200 && res.status < 300) {
        return { sent: true, invalidToken: false };
    }

    const invalidToken = isInvalidTokenResponse(res);
    console.warn("[PUSH] FCM send failed:", res.status, res.data?.error?.message || "");
    return { sent: false, invalidToken };
};

const buildPreview = (message) => {
    if (message?.body) {
        const text = String(message.body);
        return text.length > 180 ? `${text.slice(0, 177)}...` : text;
    }
    if (message?.imageUrl) return "📷 Photo";
    return "New message";
};

/**
 * Push a chat message to the opposite party (parent <-> child).
 * Fire-and-forget: never throws.
 */
export const sendChatPushNotification = async (childDeviceId, message) => {
    try {
        if (!loadServiceAccount() || !childDeviceId || !message) return;

        const device = await prisma.childDevice.findUnique({
            where: { id: childDeviceId },
            select: {
                id: true,
                deviceName: true,
                fcmToken: true,
                parent: { select: { id: true, fcmToken: true } },
            },
        });
        if (!device) return;

        const toParent = message.senderRole === "CHILD";
        const token = toParent ? device.parent?.fcmToken : device.fcmToken;
        if (!token) {
            console.warn(
                `[PUSH] Skipping chat push: no fcmToken for ${toParent ? `parent:${device.parent?.id}` : `child:${device.id}`}`,
            );
            return;
        }

        const title = toParent ? device.deviceName || "Child Device" : "Parent";
        const body = buildPreview(message);
        const channelId = toParent ? "parent_chat_sound_v2" : "child_chat_sound_v2";

        const result = await sendDataPush(token, {
            title,
            body,
            channelId,
            data: {
                type: "chat_message",
                childDeviceId: device.id,
                chatChildDeviceId: device.id,
                messageId: message.id,
                senderRole: message.senderRole,
                title,
                body,
            },
        });

        if (result.invalidToken) {
            if (toParent && device.parent?.id) {
                await prisma.parent.updateMany({
                    where: { id: device.parent.id, fcmToken: token },
                    data: { fcmToken: null },
                });
            } else {
                await prisma.childDevice.updateMany({
                    where: { id: device.id, fcmToken: token },
                    data: { fcmToken: null },
                });
            }
        }
    } catch (err) {
        console.warn("[PUSH] sendChatPushNotification error:", err.message);
    }
};

/**
 * Store an FCM token for a parent or child device. Tokens are unique across
 * both tables, so release it from any other owner first.
 */
export const registerPushToken = async ({ role, ownerId, token }) => {
    const cleanToken = typeof token === "string" ? token.trim() : "";
    if (!ownerId || !cleanToken || cleanToken.length > 4096) return false;

    await prisma.$transaction(async (tx) => {
        if (role === "PARENT") {
            await tx.parent.updateMany({
                where: { fcmToken: cleanToken, id: { not: ownerId } },
                data: { fcmToken: null },
            });
            await tx.childDevice.updateMany({
                where: { fcmToken: cleanToken },
                data: { fcmToken: null },
            });
            await tx.parent.update({
                where: { id: ownerId },
                data: { fcmToken: cleanToken },
            });
        } else {
            await tx.childDevice.updateMany({
                where: { fcmToken: cleanToken, id: { not: ownerId } },
                data: { fcmToken: null },
            });
            await tx.parent.updateMany({
                where: { fcmToken: cleanToken },
                data: { fcmToken: null },
            });
            await tx.childDevice.update({
                where: { id: ownerId },
                data: { fcmToken: cleanToken },
            });
        }
    });
    return true;
};
