import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { send } from "./mail";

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
  // The sender a change of address needs: the link that confirms the
  // new address goes there. Without it, every change is refused.
  emailVerification: {
    sendVerificationEmail: ({ user, url }) =>
      send({ to: user.email, subject: "Confirm this address", url }),
  },
  user: {
    changeEmail: {
      enabled: true,
      // Someone whose address is confirmed approves the change from it.
      sendChangeEmailConfirmation: ({ user, newEmail, url }) =>
        send({
          to: user.email,
          subject: `Approve the change to ${newEmail}`,
          url,
        }),
    },
  },
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});
