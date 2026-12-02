import nodemailer from "nodemailer";
import { env } from "../config/dotenv.js";

// ============================================================
// SMTP TRANSPORTER
// ============================================================

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,

  auth: {
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
  },

  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 20000,
});

// ============================================================
// VERIFY SMTP CONNECTION
// ============================================================

export const verifySmtpConnection = async () => {
  try {
    await transporter.verify();

    console.log("[SMTP] Gmail SMTP connection successful");

    return true;
  } catch (error) {
    console.error("[SMTP CONNECTION ERROR]", {
      code: error.code,
      command: error.command,
      response: error.response,
      message: error.message,
    });

    throw error;
  }
};

// ============================================================
// SEND SIGNUP OTP EMAIL
// ============================================================

export const sendOtpEmail = async (email, otp) => {
  try {
    const expiresIn = env.OTP_EXPIRES_MINUTES;

    const info = await transporter.sendMail({
      from: env.EMAIL_FROM,
      to: email,
      subject: "Parent Account Verification - OTP",

      text: `
Your Parent Account verification code is: ${otp}

This code will expire in ${expiresIn} minutes.

If you did not request this verification, please ignore this email.
      `,

      html: `
        <!DOCTYPE html>
        <html>
          <body style="
            margin: 0;
            padding: 30px;
            background: #f4f4f4;
            font-family: Arial, sans-serif;
          ">
            <div style="
              max-width: 480px;
              margin: auto;
              padding: 30px;
              background: #ffffff;
              border-radius: 10px;
            ">
              <h2 style="color: #222;">
                Parent Account Verification
              </h2>

              <p style="color: #555;">
                Use the verification code below to complete
                your parent account registration.
              </p>

              <div style="
                margin: 25px 0;
                padding: 18px;
                background: #f1f1f1;
                border-radius: 8px;
                text-align: center;
                font-size: 32px;
                font-weight: bold;
                letter-spacing: 8px;
                color: #222;
              ">
                ${otp}
              </div>

              <p style="color: #555;">
                This code expires in
                <strong>${expiresIn} minutes</strong>.
              </p>

              <p style="font-size: 13px; color: #888;">
                If you did not request this verification,
                please ignore this email.
              </p>
            </div>
          </body>
        </html>
      `,
    });

    console.log("[OTP EMAIL SENT]", {
      messageId: info.messageId,
      recipient: email,
    });

    return info;
  } catch (error) {
    console.error("[OTP EMAIL ERROR]", {
      code: error.code,
      command: error.command,
      response: error.response,
      message: error.message,
    });

    throw error;
  }
};

export default transporter;