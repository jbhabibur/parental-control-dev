import { z } from "zod";

// Create Child Account Validation
export const createChildSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Child name must be at least 2 characters")
    .max(100, "Child name cannot exceed 100 characters"),
});
