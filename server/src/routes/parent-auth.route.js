import express from "express";
import {
  registerParent,
  verifySignupOtp,
  resendSignupOtp,
  loginParent,
  googleAuthParent,
} from "../controllers/parent-auth.controller.js";

const parentAuthRouter = express.Router();

// ==========================================
// 1. TWO-STEP EMAIL OTP REGISTRATION
// ==========================================
// Step 1: Validate signup payload, store pending data in Redis, and send 6-digit OTP via email
parentAuthRouter.post("/signup", registerParent);

// Step 2: Verify 6-digit OTP from Redis and permanently create Parent account in PostgreSQL
parentAuthRouter.post("/verify-otp", verifySignupOtp);

// Resend a fresh 6-digit OTP to the pending user's email
parentAuthRouter.post("/resend-otp", resendSignupOtp);

// ==========================================
// 2. STANDARD AUTHENTICATION
// ==========================================
// Local Email & Password Sign-In
parentAuthRouter.post("/signin", loginParent);

// Reserved route for future Google OAuth Sign-In
parentAuthRouter.post("/google", googleAuthParent);

export default parentAuthRouter;
