/** The policy the defended sign-in app runs. */
import type { SecurityPolicy } from "@bunnery/security";

/** Five sign-ins a day per attempted account, refused ones included, and a CAPTCHA once one has failed twice. */
export const DEFENDED_POLICY: SecurityPolicy = {
  internal: false,
  limits: [
    {
      id: "login-per-account",
      limit: 5,
      window: "1d",
      key: "username",
      profile: "login",
    },
  ],
  captcha: {
    rules: [
      {
        id: "sign-in-captcha",
        profile: "login",
        provider: "pow",
        require: {
          afterFailures: 2,
          window: "15m",
          by: "username",
          for: "15m",
        },
      },
    ],
  },
};
