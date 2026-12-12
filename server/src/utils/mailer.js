import nodemailer from "nodemailer";
import { env } from "../config/dotenv.js";

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  auth: {
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
  },
});

export const verifySmtpConnection = async () => {
  await transporter.verify();
  return true;
};

export const sendOtpEmail = async (email, otp) => {
  const expiresIn = env.OTP_EXPIRES_MINUTES;
  const info = await transporter.sendMail({
    from: env.EMAIL_FROM,
    to: email,
    subject: "Verify your Parent account",
    text: `Your verification code is ${otp}. It expires in ${expiresIn} minutes.`,
    html: `<p>Your verification code is <strong>${otp}</strong>.</p><p>It expires in ${expiresIn} minutes.</p>`,
  });

  const acceptedRecipients = Array.isArray(info.accepted)
    ? info.accepted.map((recipient) => String(recipient).toLowerCase())
    : [];
  if (!acceptedRecipients.includes(String(email).toLowerCase())) {
    throw new Error("SMTP server did not accept the verification email recipient.");
  }

  return info;
};

export default {
  verifySmtpConnection,
  sendOtpEmail,
};
