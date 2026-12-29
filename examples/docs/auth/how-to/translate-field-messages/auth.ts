import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { profile } from "./fields";

export const auth = betterAuth({
  baseURL: "http://localhost:3000",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  user: { additionalFields: profile.additionalFields },
  plugins: [profile.plugin()],
  onAPIError: { throw: true },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER],
    },
  },
});
