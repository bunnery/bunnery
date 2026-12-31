import type { BunRequest } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { auth } from "./auth";

const env = Bun.env;
const signIn = authSignInProfiles(auth);

const security = createSecurity<BunRequest>({
  policy: {
    internal: false,
    captcha: {
      rules: [
        {
          id: "sign-in-captcha",
          profile: "login",
          provider: "turnstile",
          require: {
            afterFailures: 2,
            window: "15m",
            by: "username",
            for: "15m",
          },
        },
      ],
    },
  },
  identify: async (req) => await signIn.identify(req),
  captcha: captchaProviders({
    turnstile: turnstile({
      siteKey: env.TURNSTILE_SITE_KEY ?? "replace-me",
      secret: env.TURNSTILE_SECRET ?? "replace-me",
      // Unset, Cloudflare's own address.
      verifyUrl: env.TURNSTILE_VERIFY_URL,
    }),
  }),
});

const app = new BunHttpAdapter();
await installSecurity(app, security);
app.use(signIn.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
