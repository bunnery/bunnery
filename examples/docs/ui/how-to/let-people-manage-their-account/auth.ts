import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  // A new address is confirmed by a link sent to it.
  emailVerification: {
    sendVerificationEmail: ({ user, url }) => {
      // Send it with your mailer.
      console.log(`Verify ${user.email}: ${url}`);
      return Promise.resolve();
    },
  },
  user: {
    // A field of your app's own, which people may change on /account.
    additionalFields: {
      company: { type: "string", required: false, input: true },
    },
    // /account/security offers a new e-mail address. Someone whose
    // address is verified approves the change from the old one first.
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: ({ user, newEmail, url }) => {
        // Send it with your mailer, to the address they have now.
        console.log(`${user.email}: approve ${newEmail}: ${url}`);
        return Promise.resolve();
      },
    },
  },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});
