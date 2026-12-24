/**
 * No secret reaches the description: a marker planted in every
 * secret-bearing option (better-auth's `secret`, each provider's
 * `clientSecret`, generic OAuth's, the captcha plugin's `secretKey`, the
 * database's address, and the source of every callback) appears nowhere in
 * its JSON, by construction (fields are picked one at a time) and checked
 * here. The negative control copies an option object the way a careless
 * reader would, and finds the marker.
 */
import { passkey } from "@better-auth/passkey";
import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  captcha,
  emailOTP,
  genericOAuth,
  magicLink,
  organization,
  phoneNumber,
  twoFactor,
} from "better-auth/plugins";
import { describeAuth } from "../../lib/ui";

const MARKER = "planted-marker-7f3a9c";

/** A callback whose own source names the marker. */
const sender = async (data: unknown): Promise<void> => {
  void data;
  void "planted-marker-7f3a9c";
};

function plantedAuth() {
  const database = memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  });
  Object.assign(database, { url: `postgres://app:${MARKER}@db.internal/app` });
  return betterAuth({
    baseURL: "http://localhost",
    secret: `${MARKER}-${"x".repeat(40)}`,
    database,
    logger: { disabled: true },
    onAPIError: { throw: true, errorURL: "/auth/error" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: sender,
    },
    emailVerification: { sendVerificationEmail: sender },
    socialProviders: {
      github: { clientId: "public-id", clientSecret: MARKER },
      google: { clientId: "public-id", clientSecret: `${MARKER}-google` },
    },
    user: {
      changeEmail: { enabled: true, sendChangeEmailConfirmation: sender },
      deleteUser: { enabled: true, sendDeleteAccountVerification: sender },
    },
    plugins: [
      twoFactor({ otpOptions: { sendOTP: sender } }),
      passkey(),
      magicLink({ sendMagicLink: sender }),
      emailOTP({ sendVerificationOTP: sender }),
      phoneNumber({ sendOTP: sender }),
      organization({ sendInvitationEmail: sender }),
      captcha({ provider: "cloudflare-turnstile", secretKey: MARKER }),
      genericOAuth({
        config: [
          {
            providerId: "staff",
            clientId: "public-id",
            clientSecret: MARKER,
            authorizationUrl: "http://localhost/oauth/authorize",
            tokenUrl: "http://localhost/oauth/token",
          },
        ],
      }),
    ],
  });
}

describe("describeAuth carries no secret", () => {
  test("the planted marker appears nowhere in the description", async () => {
    const auth = plantedAuth();
    const json = JSON.stringify(await describeAuth(auth, { warn: false }));
    expect(json.length).toBeGreaterThan(500);
    expect(json.includes(MARKER)).toBe(false);
  });

  test("negative control: copying an option object instead of picking fields leaks it", () => {
    const auth = plantedAuth();
    const captchaPlugin = auth.options.plugins?.find(
      (plugin) => plugin.id === "captcha",
    ) as { options?: unknown };
    expect(JSON.stringify(captchaPlugin.options).includes(MARKER)).toBe(true);
    expect(JSON.stringify(auth.options.socialProviders).includes(MARKER)).toBe(
      true,
    );
  });
});
