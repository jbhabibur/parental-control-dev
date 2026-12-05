import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../../.data");
const STORE_PATH = path.join(DATA_DIR, "live-store.json");

let store = {
  screenByDevice: {},
  galleryByDevice: {},
  permissionsByDevice: {},
};

const loadStore = () => {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        store = {
          screenByDevice: parsed.screenByDevice || {},
          galleryByDevice: parsed.galleryByDevice || {},
          permissionsByDevice: parsed.permissionsByDevice || {},
        };
      }
    }
  } catch {
    // Fallback to empty store
  }
};

loadStore();

let persistTimer = null;
const schedulePersist = () => {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(store), "utf-8");
    } catch {
      // Non-fatal
    }
  }, 500);
};

export const recordScreenEvent = (deviceId, { state, timestamp, deviceName }) => {
  if (!deviceId) return null;
  const normalizedState = String(state || "").toUpperCase() === "OFF" ? "OFF" : "ON";
  const ts = timestamp ? new Date(Number(timestamp) || timestamp).toISOString() : new Date().toISOString();

  const existing = store.screenByDevice[deviceId] || {
    isScreenOn: true,
    lastChangedAt: ts,
    events: [],
  };

  const event = {
    id: `scr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    state: normalizedState,
    timestamp: ts,
    deviceName: deviceName || "Child Device",
  };

  const nextEvents = [event, ...(existing.events || [])].slice(0, 60);
  store.screenByDevice[deviceId] = {
    isScreenOn: normalizedState === "ON",
    lastChangedAt: ts,
    events: nextEvents,
  };
  schedulePersist();
  return { ...store.screenByDevice[deviceId], latestEvent: event };
};

export const getScreenEvents = (deviceId) => {
  if (!deviceId || !store.screenByDevice[deviceId]) {
    return {
      isScreenOn: null,
      lastChangedAt: null,
      events: [],
    };
  }
  return store.screenByDevice[deviceId];
};

export const saveGalleryPhotos = (deviceId, photos = []) => {
  if (!deviceId || !Array.isArray(photos)) return [];
  const sanitized = photos
    .filter((p) => p && p.id && p.thumbnailBase64)
    .slice(0, 60)
    .map((p) => ({
      id: String(p.id),
      filename: String(p.filename || `photo_${p.id}.jpg`),
      takenAt: p.takenAt ? Number(p.takenAt) : Date.now(),
      width: Number(p.width || 0),
      height: Number(p.height || 0),
      thumbnailBase64: String(p.thumbnailBase64),
    }));

  store.galleryByDevice[deviceId] = {
    updatedAt: new Date().toISOString(),
    photos: sanitized,
  };
  schedulePersist();
  return store.galleryByDevice[deviceId];
};

export const getGalleryPhotos = (deviceId) => {
  if (!deviceId || !store.galleryByDevice[deviceId]) {
    return {
      updatedAt: null,
      photos: [],
    };
  }
  return store.galleryByDevice[deviceId];
};

export const saveDevicePermissionStatus = (
  deviceId,
  { permissions = null, missingPermissions = [], missingPermissionsCount = 0 } = {},
) => {
  if (!deviceId) return null;
  const entry = {
    permissions: permissions && typeof permissions === "object" ? permissions : null,
    missingPermissions: Array.isArray(missingPermissions) ? missingPermissions : [],
    missingPermissionsCount: Number(missingPermissionsCount) || 0,
    updatedAt: new Date().toISOString(),
  };
  store.permissionsByDevice[deviceId] = entry;
  schedulePersist();
  return entry;
};

export const getDevicePermissionStatus = (deviceId) => {
  if (!deviceId || !store.permissionsByDevice[deviceId]) {
    return {
      permissions: null,
      missingPermissions: [],
      missingPermissionsCount: 0,
      updatedAt: null,
    };
  }
  return store.permissionsByDevice[deviceId];
};

export const clearDeviceLiveData = (deviceId) => {
  if (!deviceId) return;
  delete store.screenByDevice[deviceId];
  delete store.galleryByDevice[deviceId];
  delete store.permissionsByDevice[deviceId];
  schedulePersist();
};

export const clearAllLiveData = () => {
  store = {
    screenByDevice: {},
    galleryByDevice: {},
    permissionsByDevice: {},
  };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store), "utf-8");
  } catch {
    // Non-fatal
  }
};
