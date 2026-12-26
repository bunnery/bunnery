import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { auth } from "./auth";

// Marks better-auth's sign-in routes as logins,
// and reads the account each one is for.
const signIn = authSignInProfiles(auth);

const askAfterTwo = {
  afterFailures: 2,
  window: "15m",
  by: "username",
  for: "15m",
} as const;

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    captcha: {
      rules: [
        {
          id: "sign-in-captcha",
          profile: "login",
          provider: "pow",
          require: askAfterTwo,
        },
      ],
    },
  },
  identify: async (req) => await signIn.identify(req),
  captcha: captchaProviders({
    pow: powChallenge({
      secret: "replace-me-with-32-random-characters",
    }),
  }),
});

const app = new BunHttpAdapter();
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
