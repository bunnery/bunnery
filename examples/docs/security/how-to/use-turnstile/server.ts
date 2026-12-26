import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "signup",
          when: { path: { equals: "/signup" } },
          provider: "turnstile",
        },
      ],
    },
  },
  captcha: captchaProviders({
    turnstile: turnstile({
      siteKey: env.TURNSTILE_SITE_KEY ?? "replace-me",
      secret: env.TURNSTILE_SECRET ?? "replace-me",
      action: "signup",
      // Unset in production: Cloudflare's own address.
      verifyUrl: env.TURNSTILE_VERIFY_URL,
    }),
  }),
});

const signUp = () => new Response("Signed up!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, signUp, {
    captcha: { body: true },
  }),
});

console.log(`Listening on ${server.url}`);
