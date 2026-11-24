import { z } from "zod";

const phoneSchema = z
  .string()
  .trim()
  .min(7, "Phone number is too short")
  .max(20, "Phone number cannot exceed 20 characters")
  .regex(/^\+?[0-9\s\-()]+$/, "Invalid phone number format");

// ========== Parent Registration Validation ==========
export const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(100, "Name cannot exceed 100 characters")
      .optional()
      .or(z.literal("")),

    email: z
      .string()
      .trim()
      .email("Invalid email address")
      .max(255)
      .optional()
      .or(z.literal("")),

    phone: phoneSchema.optional().or(z.literal("")),

    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(72, "Password cannot exceed 72 characters"),

    confirmPassword: z
      .string()
      .min(1, "Confirm password is required")
      .optional(),

    channel: z.enum(["email", "whatsapp"]).optional(),
  })
  .superRefine((data, ctx) => {
    const hasEmail = Boolean(data.email && data.email.trim() !== "");
    const hasPhone = Boolean(data.phone && data.phone.trim() !== "");

    if (!hasEmail && !hasPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Either email or phone number is required",
      });
    }

    if (
      data.confirmPassword !== undefined &&
      data.password !== data.confirmPassword
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "Passwords do not match",
      });
    }

    if (data.channel === "whatsapp" && !hasPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["phone"],
        message: "Phone number is required for WhatsApp OTP",
      });
    }

    if (data.channel === "email" && !hasEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Email address is required for Email OTP",
      });
    }
  });

// ========== Google Sign-In / Registration Validation ==========
export const googleAuthSchema = z.object({
  idToken: z.string().min(10, "Valid Google ID token is required"),
});

// ========== Send Verification OTP Validation ==========
export const sendVerificationSchema = z
  .object({
    target: z.string().trim().min(3).optional(),
    email: z.string().trim().email("Invalid email address").optional(),
    phone: phoneSchema.optional(),
    channel: z.enum(["email", "whatsapp"]).default("email"),
  })
  .superRefine((data, ctx) => {
    const resolvedTarget =
      data.target || (data.channel === "whatsapp" ? data.phone : data.email);

    if (!resolvedTarget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["target"],
        message:
          data.channel === "whatsapp"
            ? "WhatsApp phone number is required"
            : "Email address is required",
      });
      return;
    }

    if (data.channel === "email") {
      const parsed = z.string().email().safeParse(resolvedTarget);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["target"],
          message: "Invalid email address for email channel",
        });
      }
    } else if (data.channel === "whatsapp") {
      const parsed = phoneSchema.safeParse(resolvedTarget);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["target"],
          message: "Invalid WhatsApp phone number",
        });
      }
    }
  });

// ========== Verify OTP Code Validation ==========
export const verifyCodeSchema = z
  .object({
    target: z.string().trim().min(3).optional(),
    email: z.string().trim().email("Invalid email address").optional(),
    phone: phoneSchema.optional(),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "OTP must be exactly 6 digits"),
  })
  .superRefine((data, ctx) => {
    if (!data.target && !data.email && !data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["target"],
        message: "Verification target (email or phone) is required",
      });
    }
  });

// ========== Parent Login Validation (Email or Phone) ==========
export const loginSchema = z
  .object({
    identifier: z.string().trim().min(3).optional(),
    email: z.string().trim().email("Invalid email address").optional(),
    phone: phoneSchema.optional(),
    password: z.string().min(1, "Password is required").max(72),
  })
  .superRefine((data, ctx) => {
    if (!data.identifier && !data.email && !data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identifier"],
        message: "Email or phone number is required",
      });
    }
  });

// ========== Refresh Token Validation ==========
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

// ========== MFA Login Verification ==========
export const verifyLoginMfaSchema = z.object({
  challengeToken: z.string().min(1, "MFA challenge token is required"),
  token: z.string().regex(/^\d{6}$/, "OTP must be exactly 6 digits"),
});
