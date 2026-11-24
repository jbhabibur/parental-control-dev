import { z } from "zod";

// Parent generates 6-digit pairing code & QR without needing a pre-created childId
export const pairingSchema = z.object({}).optional().default({});

// Complete device pairing validation (Child device - 1 Device = 1 Child)
export const completePairingSchema = z.object({
  pairingCode: z.string().regex(/^\d{6}$/, "Pairing code must be 6 digits"),

  deviceIdentifier: z.string().min(1).max(255),

  deviceName: z.string().min(1).max(150),

  platform: z.enum(["ANDROID", "IOS"]),

  osVersion: z.string().max(100).optional(),

  appVersion: z.string().max(50).optional(),

  // Guardian/Child Consent validation
  consentAccepted: z.literal(true, {
    errorMap: () => ({ message: "Guardian consent must be accepted" }),
  }),

  consentTimestamp: z.string().datetime().optional(),

  // Child Profile from EditChildProfileScreen
  childProfile: z
    .object({
      name: z.string().min(1).max(150),
      avatar: z.string().max(50).optional(),
      birthYear: z
        .number()
        .int()
        .min(1990)
        .max(new Date().getFullYear())
        .optional(),
      birthMonth: z.string().max(20).optional(),
    })
    .optional(),
});
