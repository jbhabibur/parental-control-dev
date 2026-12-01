import dotenv from "dotenv";

dotenv.config();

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
  "MFA_ENCRYPTION_KEY",
  "OTP_EXPIRES_MINUTES",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASS",
  "EMAIL_FROM",
  "WHATSAPP_API_VERSION",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_OTP_TEMPLATE",
  "WHATSAPP_OTP_LANG",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "CLIENT_ORIGINS",
  "FRONTEND_URL",
];

for (const variable of requiredVariables) {
  if (!process.env[variable]?.trim()) {
    throw new Error(`Missing required environment variable: ${variable}`);
  }
}

const port = Number(process.env.PORT);
if (Number.isNaN(port) || port <= 0) {
  throw new Error("Invalid PORT environment variable");
}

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

  MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY.trim(),

  OTP_EXPIRES_MINUTES: process.env.OTP_EXPIRES_MINUTES.trim(),

  SMTP_HOST: process.env.SMTP_HOST.trim(),
  SMTP_PORT: process.env.SMTP_PORT.trim(),
  SMTP_SECURE: process.env.SMTP_SECURE.trim(),
  SMTP_USER: process.env.SMTP_USER.trim(),
  SMTP_PASS: process.env.SMTP_PASS.trim(),
  EMAIL_FROM: process.env.EMAIL_FROM.trim(),

  WHATSAPP_API_VERSION: process.env.WHATSAPP_API_VERSION.trim(),
  WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID.trim(),
  WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN.trim(),
  WHATSAPP_OTP_TEMPLATE: process.env.WHATSAPP_OTP_TEMPLATE.trim(),
  WHATSAPP_OTP_LANG: process.env.WHATSAPP_OTP_LANG.trim(),

  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME.trim(),
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY.trim(),
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET.trim(),

  CLIENT_ORIGINS: process.env.CLIENT_ORIGINS
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  FRONTEND_URL: process.env.FRONTEND_URL.trim(),
};

export default env;