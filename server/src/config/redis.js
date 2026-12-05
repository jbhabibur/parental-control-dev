
import { createClient } from "redis";

const redisUrl = (process.env.REDIS_URL || "").trim();

if (!redisUrl) {
  throw new Error("[REDIS] REDIS_URL is required in server/.env");
}

// ============================================================
// REDIS CONNECTION
// ============================================================

let redisConnected = false;
let redisErrorLogged = false;

const redisClient = createClient({
  url: redisUrl,
  socket: {
    connectTimeout: 2000,
    reconnectStrategy: (retries) => {
      if (retries > 5) return 5000;
      return Math.min(retries * 250, 1500);
    },
  },
});

redisClient.on("error", (err) => {
  if (!redisErrorLogged) {
    console.error("[REDIS] Client error:", err.message);
    redisErrorLogged = true;
  }
});

redisClient.on("ready", () => {
  redisConnected = true;
  redisErrorLogged = false;
  console.log("[REDIS] Connection ready.");
});

redisClient.on("end", () => {
  redisConnected = false;
});

redisClient.on("reconnecting", () => {
  if (!redisErrorLogged) {
    console.log("[REDIS] Reconnecting...");
  }
});

// Non-blocking initial connect so the HTTP/Socket server starts even if Redis is offline.
// In-memory fallback stores keep OTP and L1 policy cache working until Redis comes online.
const initialConnectPromise = redisClient
  .connect()
  .then(() => {
    redisConnected = true;
    console.log("[REDIS] Connected successfully.");
  })
  .catch((err) => {
    console.warn("[REDIS] Initial connect skipped (using fallback store):", err?.message || err);
  });

await Promise.race([
  initialConnectPromise,
  new Promise((resolve) => setTimeout(resolve, 1500)),
]);

// ============================================================
// IN-MEMORY OTP / EPHEMERAL FALLBACK STORE (when Redis is offline)
// ============================================================

const MEMORY_KV_STORE = new Map();

export const getRedisOrMemory = async (key) => {
  if (redisConnected && redisClient.isReady) {
    try {
      return await redisClient.get(key);
    } catch (err) {
      console.warn("[REDIS] GET fallback to memory:", err?.message || err);
    }
  }
  const entry = MEMORY_KV_STORE.get(key);
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    MEMORY_KV_STORE.delete(key);
    return null;
  }
  return entry.value;
};

export const setRedisOrMemory = async (key, value, ttlSeconds = 600) => {
  const ttl = Number(ttlSeconds) > 0 ? Number(ttlSeconds) : 600;
  MEMORY_KV_STORE.set(key, {
    value: String(value),
    expiresAt: Date.now() + ttl * 1000,
  });

  if (redisConnected && redisClient.isReady) {
    try {
      await redisClient.set(key, String(value), { EX: ttl });
    } catch (err) {
      console.warn("[REDIS] SET fallback to memory:", err?.message || err);
    }
  }
};

export const delRedisOrMemory = async (key) => {
  MEMORY_KV_STORE.delete(key);
  if (redisConnected && redisClient.isReady) {
    try {
      await redisClient.del(key);
    } catch (err) {
      console.warn("[REDIS] DEL fallback to memory:", err?.message || err);
    }
  }
};

// ============================================================
// POLICY CACHE CONFIGURATION
// ============================================================

const L1_CACHE = new Map();
const CACHE_TTL_SECONDS = 300;

const getDeviceKey = (deviceId) =>
  `policy:device:${deviceId}`;

const getHardwareKey = (hardwareId) =>
  `policy:hw:${hardwareId}`;

// ============================================================
// CACHE DEVICE POLICY
// ============================================================

export const cacheDevicePolicy = async (
  deviceId,
  hardwareId,
  policyPayload,
) => {
  if (!deviceId || !policyPayload) return;

  const entry = {
    data: policyPayload,
    expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
  };

  L1_CACHE.set(getDeviceKey(deviceId), entry);

  if (hardwareId) {
    L1_CACHE.set(getHardwareKey(hardwareId), entry);
  }

  if (!redisClient.isReady) return;

  try {
    const serialized = JSON.stringify(policyPayload);

    const operations = [
      redisClient.setEx(
        getDeviceKey(deviceId),
        CACHE_TTL_SECONDS,
        serialized,
      ),
    ];

    if (hardwareId) {
      operations.push(
        redisClient.setEx(
          getHardwareKey(hardwareId),
          CACHE_TTL_SECONDS,
          serialized,
        ),
      );
    }

    await Promise.all(operations);
  } catch (error) {
    console.error(
      "[CACHE] Policy cache write failed:",
      error.message,
    );
  }
};

// ============================================================
// GET CACHED POLICY (L1 + L2)
// ============================================================

const getCachedPolicy = async (key) => {
  const l1 = L1_CACHE.get(key);

  if (l1 && l1.expiresAt > Date.now()) {
    return l1.data;
  }

  if (l1) {
    L1_CACHE.delete(key);
  }

  if (!redisClient.isReady) return null;

  try {
    const raw = await redisClient.get(key);

    if (!raw) return null;

    const parsed = JSON.parse(raw);

    L1_CACHE.set(key, {
      data: parsed,
      expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
    });

    return parsed;
  } catch (error) {
    console.error(
      "[CACHE] Policy cache read failed:",
      error.message,
    );

    return null;
  }
};

// ============================================================
// GET POLICY BY DEVICE ID
// ============================================================

export const getCachedPolicyByDeviceId = async (deviceId) => {
  if (!deviceId) return null;

  return getCachedPolicy(getDeviceKey(deviceId));
};

// ============================================================
// GET POLICY BY HARDWARE ID
// ============================================================

export const getCachedPolicyByHardwareId = async (hardwareId) => {
  if (!hardwareId) return null;

  return getCachedPolicy(getHardwareKey(hardwareId));
};

// ============================================================
// INVALIDATE POLICY CACHE
// ============================================================

export const invalidateDevicePolicyCache = async (
  deviceId,
  hardwareId,
) => {
  const keys = [];

  if (deviceId) {
    const key = getDeviceKey(deviceId);
    L1_CACHE.delete(key);
    keys.push(key);
  }

  if (hardwareId) {
    const key = getHardwareKey(hardwareId);
    L1_CACHE.delete(key);
    keys.push(key);
  }

  if (!redisClient.isReady || keys.length === 0) return;

  try {
    await redisClient.del(keys);
  } catch (error) {
    console.error(
      "[CACHE] Policy cache invalidation failed:",
      error.message,
    );
  }
};

export const clearAllPolicyCaches = async () => {
  L1_CACHE.clear();
  MEMORY_KV_STORE.clear();

  if (!redisClient.isReady) return;

  try {
    const keysToDelete = [];
    for await (const key of redisClient.scanIterator({ MATCH: "policy:*", COUNT: 100 })) {
      keysToDelete.push(key);
    }
    if (keysToDelete.length > 0) {
      await redisClient.del(keysToDelete);
    }
  } catch (error) {
    console.error("[CACHE] Clear all policy caches failed:", error.message);
  }
};

// ============================================================
// EXPORT SHARED REDIS CLIENT
// ============================================================

export default redisClient;
