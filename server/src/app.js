import express from "express";
import path from "path";
import cors from "cors";
import helmet from "helmet";

import indexRouter from "./routes/index.routes.js";

import {
  notFoundHandler,
  errorHandler,
} from "./middlewares/error.middleware.js";

const app = express();

// Security middleware (crossOriginResourcePolicy allows mobile/web apps to load /uploads images)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// CORS middleware
const allowedOrigins = [
  ...(process.env.CLIENT_ORIGINS || "").split(","),
  ...(process.env.FRONTEND_URL || "").split(","),
]
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  }),
);

// Serve locally saved chat images from /uploads
app.use("/uploads", express.static(path.resolve("uploads")));

// Body parser
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ limit: "15mb", extended: true }));

// API Request Debug Middleware
app.use((req, res, next) => {
  console.log("\n========== API REQUEST ==========");
  console.log("Method:", req.method);
  console.log("URL:", req.originalUrl);
  console.log("Body:", {
    ...req.body,
    pairingCode: req.body?.pairingCode ? "[REDACTED]" : undefined,
  });
  console.log("=================================\n");

  next();
});

// Base route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Parental Control Server with Supabase PostgreSQL is Running",
  });
});

// API routes
app.use("/api", indexRouter);

// 404 handler
app.use(notFoundHandler);

// Global error handler
app.use(errorHandler);

export default app;