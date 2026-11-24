import rateLimit from "express-rate-limit";

export const pairingRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,

  handler: (req, res) => {
    return res.status(429).json({
      success: false,
      message: "Too many pairing attempts. Please try again after 15 minutes.",
    });
  },
});
