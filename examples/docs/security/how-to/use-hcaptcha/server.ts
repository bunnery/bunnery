import { createSecurity } from "@bunnery/security";
import { captchaProviders, hcaptcha } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "contact",
          when: { path: { equals: "/contact" } },
          provider: "hcaptcha",
        },
        {
          // hCaptcha Enterprise only: its answers carry a score.
          id: "signup",
          when: { path: { equals: "/signup" } },
          provider: "hcaptcha",
          minScore: 0.7,
        },
      ],
    },
  },
  captcha: captchaProviders({
    hcaptcha: hcaptcha({
      siteKey: env.HCAPTCHA_SITE_KEY ?? "replace-me",
      secret: env.HCAPTCHA_SECRET ?? "replace-me",
      // Unset in production: hCaptcha's own address.
      verifyUrl: env.HCAPTCHA_VERIFY_URL,
    }),
  }),
});

const thanks = () => new Response("Thank you!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, thanks, {
    captcha: { body: true },
  }),
});

console.log(`Listening on ${server.url}`);
