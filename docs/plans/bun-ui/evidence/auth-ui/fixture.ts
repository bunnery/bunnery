// The probes' better-auth instance: every plugin a sign-in UI could show,
// on better-auth's memory adapter, with each e-mail and SMS callback
// recording what it was given. Run from the repository root's install
// (better-auth 1.7.27). Not product code.
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { z } from "zod";
import {
  emailOTP,
  magicLink,
  openAPI,
  organization,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";

/** What every callback was given, in order. */
export const sent: Array<{ kind: string; data: Record<string, unknown> }> = [];
const record = (kind: string) => async (data: unknown) => {
  sent.push({ kind, data: data as Record<string, unknown> });
};

/** A fresh, empty memory database. */
const freshDb = (): Record<string, unknown[]> => ({
  user: [],
  session: [],
  account: [],
  verification: [],
  twoFactor: [],
  passkey: [],
  organization: [],
  member: [],
  invitation: [],
});

export function makeAuth(
  overrides: { requireEmailVerification?: boolean; rateLimit?: boolean; errorURL?: string } = {},
) {
  return betterAuth({
    baseURL: "http://localhost:3000",
    secret: "probe-secret-not-a-real-secret-0123456789",
    trustedOrigins: ["http://localhost:3000"],
    database: memoryAdapter(freshDb()),
    ...(overrides.errorURL ? { onAPIError: { errorURL: overrides.errorURL } } : {}),
    rateLimit: { enabled: overrides.rateLimit ?? false, window: 60, max: 100 },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: overrides.requireEmailVerification ?? false,
      minPasswordLength: 10,
      maxPasswordLength: 64,
      sendResetPassword: record("reset-password"),
    },
    emailVerification: {
      sendVerificationEmail: record("verify-email"),
      sendOnSignUp: true,
    },
    socialProviders: {
      github: { clientId: "probe-client-id", clientSecret: "probe-client-secret-not-real" },
    },
    user: {
      additionalFields: {
        company: { type: "string", required: false, input: true },
        plan: { type: ["free", "team"], required: true, defaultValue: "free", input: true },
        seats: { type: "number", required: false, input: true },
        marketing: { type: "boolean", required: false, defaultValue: false, input: true },
        handle: {
          type: "string",
          required: false,
          input: true,
          validator: { input: z.string().min(3).max(20).regex(/^[a-z0-9-]+$/) },
        },
        internalScore: { type: "number", required: false, input: false },
      },
      changeEmail: { enabled: true },
      deleteUser: { enabled: true },
    },
    plugins: [
      openAPI(),
      twoFactor({ otpOptions: { sendOTP: record("two-factor-otp") } }),
      passkey(),
      magicLink({ sendMagicLink: record("magic-link") }),
      emailOTP({ sendVerificationOTP: record("email-otp") }),
      phoneNumber({ sendOTP: record("phone-otp") }),
      username(),
      organization({ sendInvitationEmail: record("invitation") }),
    ],
  });
}
