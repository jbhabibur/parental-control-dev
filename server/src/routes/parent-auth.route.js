import express from "express";
import {
  registerParent,
  verifySignupOtp,
  resendSignupOtp,
  loginParent,
  signoutParent,
  googleAuthParent,
} from "../controllers/parent-auth.controller.js";
import { protectParent } from "../middlewares/auth.middleware.js";

const parentAuthRouter = express.Router();

parentAuthRouter.post("/signup", registerParent);
parentAuthRouter.post("/verify-otp", verifySignupOtp);
parentAuthRouter.post("/resend-otp", resendSignupOtp);
parentAuthRouter.post("/signin", loginParent);
parentAuthRouter.post("/signout", protectParent, signoutParent);
parentAuthRouter.post("/google", googleAuthParent);

export default parentAuthRouter;
