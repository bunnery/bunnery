import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { captcha } from "better-auth/plugins";

// Cloudflare's test keys, which always pass. Put your
// widget's own keys in these two variables to go live.
const env = Bun.env;
const siteKey = env.TURNSTILE_SITE_KEY ?? "1x00000000000000000000AA";
const secretKey =
  env.TURNSTILE_SECRET_KEY ?? "1x0000000000000000000000000000000AA";

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  emailAndPassword: { enabled: true },
  plugins: [
    // better-auth checks each token with Cloudflare, with
    // the secret key, on these two routes.
    captcha({
      provider: "cloudflare-turnstile",
      secretKey,
      endpoints: ["/sign-in/email", "/sign-up/email"],
    }),
  ],
  onAPIError: { throw: true },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
// The pages draw the widget with the site key, the
// public half.
const ui = authUi({ auth, basePath: "/auth", captcha: { siteKey } });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
