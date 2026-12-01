import nodemailer from "nodemailer";
import { env } from "../config/dotenv.js";

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: Number(env.SMTP_PORT) || 587,
  secure: env.SMTP_SECURE === true || env.SMTP_SECURE === "true",
  auth: {
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
  },
});

export const sendOtpEmail = async (toEmail, otpCode) => {
  const expiresMinutes = env.OTP_EXPIRES_MINUTES || 10;

  const mailOptions = {
    from: env.EMAIL_FROM,
    to: toEmail,
    subject: "Your Verification Code - Parental Control",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 24px; border: 1px solid #E5E7EB; border-radius: 12px;">
        <h2 style="color: #111827; margin-bottom: 8px;">Verify Your Email</h2>
        <p style="color: #4B5563; font-size: 14px; line-height: 20px;">
          Use the 6-digit verification code below to complete your Parent account registration:
        </p>
        <div style="background: #F3F4F6; padding: 16px; text-align: center; border-radius: 10px; margin: 20px 0;">
          <span style="font-size: 30px; font-weight: 700; letter-spacing: 6px; color: #3B66F5;">
            ${otpCode}
          </span>
        </div>
        <p style="color: #6B7280; font-size: 13px;">
          This code expires in <strong>${expiresMinutes} minutes</strong>.
        </p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);
};