import dotenv from "dotenv";

dotenv.config();

// ============================================================
// REQUIRED ENVIRONMENT VARIABLES
// ============================================================

const requiredVariables = [
  "NODE_ENV",
  "PORT",
  "DATABASE_URL",
  "DIRECT_URL",
  "REDIS_URL",
  "JWT_SECRET",
  "JWT_EXPIRES_IN",
  "JWT_REFRESH_SECRET",
  "JWT_REFRESH_EXPIRES_IN",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASS",
  "EMAIL_FROM",
  "OTP_EXPIRES_MINUTES",
  "CLIENT_ORIGINS",
  "FRONTEND_URL",
  "SOCKET_ALLOW_NO_ORIGIN",
  "SOCKET_MAX_HTTP_BUFFER_SIZE",
  "SOCKET_PING_TIMEOUT",
  "SOCKET_PING_INTERVAL",
  "SOCKET_METHODS",
  "SOCKET_CREDENTIALS",
  "SOCKET_LIMIT_PENDING_REQUESTS",
  "SOCKET_SYNC_PENDING_REQUESTS_LIMIT",
  "SOCKET_DEFAULT_LIMIT_MINUTES",
  "SOCKET_DEFAULT_GEOFENCE_RADIUS",
  "SOCKET_ICON_BATCH_SIZE",
  "SOCKET_TX_MAX_WAIT",
  "SOCKET_TX_TIMEOUT",
];

// ============================================================
// VALIDATE REQUIRED VARIABLES
// ============================================================

for (const variable of requiredVariables) {
  const val = process.env[variable];
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Missing required environment variable: ${variable}`);
  }
}

// ============================================================
// HELPER VALIDATORS
// ============================================================

const parsePositiveInt = (rawValue, name) => {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    throw new Error(`Missing or invalid ${name} environment variable`);
  }
  const num = Number(rawValue.trim());
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Invalid ${name} environment variable`);
  }
  return num;
};

const parsePort = (rawValue, name) => {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    throw new Error(`Missing or invalid ${name} environment variable`);
  }
  const num = Number(rawValue.trim());
  if (!Number.isInteger(num) || num <= 0 || num > 65535) {
    throw new Error(`Invalid ${name} environment variable`);
  }
  return num;
};

const parseBoolean = (rawValue, name) => {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    throw new Error(`Missing or invalid ${name} environment variable`);
  }
  const normalized = rawValue.trim().toLowerCase();
  if (!["true", "false"].includes(normalized)) {
    throw new Error(`${name} must be true or false`);
  }
  return normalized === "true";
};

// ============================================================
// VALIDATE NUMBERS & BOOLEANS
// ============================================================

const port = parsePort(process.env.PORT, "PORT");
const smtpPort = parsePort(process.env.SMTP_PORT, "SMTP_PORT");
const smtpSecure = parseBoolean(process.env.SMTP_SECURE, "SMTP_SECURE");
const otpExpiresMinutes = parsePositiveInt(
  process.env.OTP_EXPIRES_MINUTES,
  "OTP_EXPIRES_MINUTES",
);

const socketAllowNoOrigin = parseBoolean(
  process.env.SOCKET_ALLOW_NO_ORIGIN,
  "SOCKET_ALLOW_NO_ORIGIN",
);
const socketCredentials = parseBoolean(
  process.env.SOCKET_CREDENTIALS,
  "SOCKET_CREDENTIALS",
);

const socketMaxHttpBufferSize = parsePositiveInt(
  process.env.SOCKET_MAX_HTTP_BUFFER_SIZE,
  "SOCKET_MAX_HTTP_BUFFER_SIZE",
);
const socketPingTimeout = parsePositiveInt(
  process.env.SOCKET_PING_TIMEOUT,
  "SOCKET_PING_TIMEOUT",
);
const socketPingInterval = parsePositiveInt(
  process.env.SOCKET_PING_INTERVAL,
  "SOCKET_PING_INTERVAL",
);
const socketLimitPendingRequests = parsePositiveInt(
  process.env.SOCKET_LIMIT_PENDING_REQUESTS,
  "SOCKET_LIMIT_PENDING_REQUESTS",
);
const socketSyncPendingRequestsLimit = parsePositiveInt(
  process.env.SOCKET_SYNC_PENDING_REQUESTS_LIMIT,
  "SOCKET_SYNC_PENDING_REQUESTS_LIMIT",
);
const socketDefaultLimitMinutes = parsePositiveInt(
  process.env.SOCKET_DEFAULT_LIMIT_MINUTES,
  "SOCKET_DEFAULT_LIMIT_MINUTES",
);
const socketDefaultGeofenceRadius = parsePositiveInt(
  process.env.SOCKET_DEFAULT_GEOFENCE_RADIUS,
  "SOCKET_DEFAULT_GEOFENCE_RADIUS",
);
const socketIconBatchSize = parsePositiveInt(
  process.env.SOCKET_ICON_BATCH_SIZE,
  "SOCKET_ICON_BATCH_SIZE",
);
const socketTxMaxWait = parsePositiveInt(
  process.env.SOCKET_TX_MAX_WAIT,
  "SOCKET_TX_MAX_WAIT",
);
const socketTxTimeout = parsePositiveInt(
  process.env.SOCKET_TX_TIMEOUT,
  "SOCKET_TX_TIMEOUT",
);

const socketMethods = process.env.SOCKET_METHODS.split(",")
  .map((method) => method.trim().toUpperCase())
  .filter(Boolean);

if (socketMethods.length === 0) {
  throw new Error("SOCKET_METHODS must contain at least one HTTP method");
}

const clientOrigins = process.env.CLIENT_ORIGINS.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (clientOrigins.length === 0) {
  throw new Error("CLIENT_ORIGINS must contain at least one origin");
}

// ============================================================
// EXPORT ENVIRONMENT CONFIGURATION
// ============================================================

export const env = {
  NODE_ENV: process.env.NODE_ENV.trim(),
  PORT: port,

  DATABASE_URL: process.env.DATABASE_URL.trim(),
  DIRECT_URL: process.env.DIRECT_URL.trim(),

  REDIS_URL: process.env.REDIS_URL.trim(),

  JWT_SECRET: process.env.JWT_SECRET.trim(),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN.trim(),

  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET.trim(),
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN.trim(),

  // SMTP
  SMTP_HOST: process.env.SMTP_HOST.trim(),
  SMTP_PORT: smtpPort,
  SMTP_SECURE: smtpSecure,
  SMTP_USER: process.env.SMTP_USER.trim(),
  SMTP_PASS: process.env.SMTP_PASS.trim(),
  EMAIL_FROM: process.env.EMAIL_FROM.trim(),

  // OTP
  OTP_EXPIRES_MINUTES: otpExpiresMinutes,

  // Frontend / CORS
  CLIENT_ORIGINS: clientOrigins,
  FRONTEND_URL: process.env.FRONTEND_URL.trim(),

  // Socket.IO
  SOCKET_ALLOW_NO_ORIGIN: socketAllowNoOrigin,
  SOCKET_MAX_HTTP_BUFFER_SIZE: socketMaxHttpBufferSize,
  SOCKET_PING_TIMEOUT: socketPingTimeout,
  SOCKET_PING_INTERVAL: socketPingInterval,
  SOCKET_METHODS: socketMethods,
  SOCKET_CREDENTIALS: socketCredentials,
  SOCKET_LIMIT_PENDING_REQUESTS: socketLimitPendingRequests,
  SOCKET_SYNC_PENDING_REQUESTS_LIMIT: socketSyncPendingRequestsLimit,
  SOCKET_DEFAULT_LIMIT_MINUTES: socketDefaultLimitMinutes,
  SOCKET_DEFAULT_GEOFENCE_RADIUS: socketDefaultGeofenceRadius,
  SOCKET_ICON_BATCH_SIZE: socketIconBatchSize,
  SOCKET_TX_MAX_WAIT: socketTxMaxWait,
  SOCKET_TX_TIMEOUT: socketTxTimeout,
};

export default env;