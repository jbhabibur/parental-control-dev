import express from "express";

import { createChild, getChildren } from "../controllers/child.controller.js";

import childProfileRouter from "./child-profile.route.js";

import { createChildSchema } from "../validators/child.validator.js";
import { validate } from "../middlewares/validate.middleware.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { authorize } from "../middlewares/role.middleware.js";

const router = express.Router();

// Child Account
router.post(
  "/",
  authenticate,
  authorize("PARENT"),
  validate(createChildSchema),
  createChild,
);

router.get("/", authenticate, authorize("PARENT"), getChildren);

// Child Profile routes
router.use("/", childProfileRouter);

export default router;
