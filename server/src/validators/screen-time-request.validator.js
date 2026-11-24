import { z } from "zod";

export const createScreenTimeRequestSchema = z
  .object({
    deviceId: z.string().uuid(),

    requestType: z.enum([
      "TOTAL_LIMIT_INCREASE",
      "APP_LIMIT_INCREASE",
      "TOTAL_LIMIT_UPDATE",
      "APP_LIMIT_UPDATE",
    ]),

    appIdentifier: z.string().min(1).max(255).optional(),

    requestedLimitMinutes: z.number().int().positive(),

    reason: z.string().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const isAppRequest = ["APP_LIMIT_INCREASE", "APP_LIMIT_UPDATE"].includes(
      data.requestType,
    );

    if (isAppRequest && !data.appIdentifier) {
      ctx.addIssue({
        code: "custom",
        path: ["appIdentifier"],
        message: "App identifier is required for app limit requests",
      });
    }

    if (!isAppRequest && data.appIdentifier) {
      ctx.addIssue({
        code: "custom",
        path: ["appIdentifier"],
        message: "App identifier is not allowed for total limit requests",
      });
    }
  });
