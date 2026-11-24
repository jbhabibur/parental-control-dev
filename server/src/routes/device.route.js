import express from "express";
import { checkDeviceRole } from "../controllers/device.controller.js";

const deviceRouter = express.Router();

// Check if a physical device is already locked to a role (PARENT or CHILD)
deviceRouter.get("/role/:hardwareId", checkDeviceRole);

export default deviceRouter;