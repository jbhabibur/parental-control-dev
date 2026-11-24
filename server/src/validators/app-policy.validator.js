import { z } from "zod";

// CREATE APP POLICY
export const createAppPolicySchema = z.object({
  appIdentifier: z.string().trim().min(1).max(255),
  appName: z.string().trim().max(150).nullable().optional(),
  decision: z.enum(["ALLOW", "BLOCK"]),
  category: z.string().trim().max(100).nullable().optional(),
});

// UPDATE APP POLICY
export const updateAppPolicySchema = z
  .object({
    appIdentifier: z.string().trim().min(1).max(255).optional(),
    appName: z.string().trim().max(150).nullable().optional(),
    decision: z.enum(["ALLOW", "BLOCK"]).optional(),
    category: z.string().trim().max(100).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field is required",
  });
