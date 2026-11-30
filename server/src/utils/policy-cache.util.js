import { createClient } from "redis";

/**
 * High-speed two-tier Policy Cache (L1 In-Memory Map + L2 Redis with automatic fallback).
 * Ensures zero-downtime, sub-millisecond reads for child device policies and parent app management.
 */
const L1_CACHE = new Map();
const CACHE_TTL_SECONDS = 300; // 5 minutes TTL, invalidated/updated immediately on any policy write

let redisClient = null;
let redisReady = false;

const initRedis = async () => {
  const redisUrl = (process.env.REDIS_URL || "").trim();
  if (!redisUrl) {
    redisReady = false;
    return;
  }

  try {
    const client = createClient({
      url: redisUrl,
      socket: {
        reconnectStrategy: (retries) => {
          if (retries > 3) return false;
          return Math.min(retries * 200, 1000);
        },
      },
    });

    client.on("error", () => {
      redisReady = false;
    });

    client.on("ready", () => {
      redisReady = true;
    });

    await client.connect();
    redisClient = client;
    redisReady = true;
    console.log("[CACHE] Redis policy cache connected.");
  } catch {
    redisReady = false;
    console.log("[CACHE] Using high-speed in-memory L1 policy cache (Redis offline).");
  }
};

initRedis();

const getDeviceKey = (deviceId) => `policy:device:${deviceId}`;
const getHardwareKey = (hardwareId) => `policy:hw:${hardwareId}`;

export const cacheDevicePolicy = async (deviceId, hardwareId, policyPayload) => {
  if (!deviceId || !policyPayload) return;

  const entry = {
    data: policyPayload,
    expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
  };

  L1_CACHE.set(getDeviceKey(deviceId), entry);
  if (hardwareId) {
    L1_CACHE.set(getHardwareKey(hardwareId), entry);
  }

  if (redisReady && redisClient) {
    try {
      const serialized = JSON.stringify(policyPayload);
      await redisClient.setEx(getDeviceKey(deviceId), CACHE_TTL_SECONDS, serialized);
      if (hardwareId) {
        await redisClient.setEx(getHardwareKey(hardwareId), CACHE_TTL_SECONDS, serialized);
      }
    } catch {
      // L1 cache still holds the latest state
    }
  }
};

export const getCachedPolicyByDeviceId = async (deviceId) => {
  if (!deviceId) return null;
  const key = getDeviceKey(deviceId);

  const l1 = L1_CACHE.get(key);
  if (l1 && l1.expiresAt > Date.now()) {
    return l1.data;
  }

  if (redisReady && redisClient) {
    try {
      const raw = await redisClient.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        L1_CACHE.set(key, {
          data: parsed,
          expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
        });
        return parsed;
      }
    } catch {
      // Ignore Redis read error
    }
  }

  return null;
};

export const getCachedPolicyByHardwareId = async (hardwareId) => {
  if (!hardwareId) return null;
  const key = getHardwareKey(hardwareId);

  const l1 = L1_CACHE.get(key);
  if (l1 && l1.expiresAt > Date.now()) {
    return l1.data;
  }

  if (redisReady && redisClient) {
    try {
      const raw = await redisClient.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        L1_CACHE.set(key, {
          data: parsed,
          expiresAt: Date.now() + CACHE_TTL_SECONDS * 1000,
        });
        return parsed;
      }
    } catch {
      // Ignore Redis read error
    }
  }

  return null;
};

export const invalidateDevicePolicyCache = async (deviceId, hardwareId) => {
  if (deviceId) L1_CACHE.delete(getDeviceKey(deviceId));
  if (hardwareId) L1_CACHE.delete(getHardwareKey(hardwareId));

  if (redisReady && redisClient) {
    try {
      if (deviceId) await redisClient.del(getDeviceKey(deviceId));
      if (hardwareId) await redisClient.del(getHardwareKey(hardwareId));
    } catch {
      // Ignore
    }
  }
};
