import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { sendMail } from "./mail";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: bunSqlAdapter({
    url: "sqlite://auth.sqlite",
    syncSchema: true,
  }),
  plugins: [
    emailOTP({
      otpLength: 6,
      expiresIn: 300, // seconds: a code works for 5 minutes
      sendVerificationOTP: async ({ email, otp }) => {
        await sendMail(email, otp);
      },
    }),
  ],
  // @bunnery/security counts the codes, so better-auth does not.
  rateLimit: { enabled: false },
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
