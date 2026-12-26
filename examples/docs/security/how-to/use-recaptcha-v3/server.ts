import { createSecurity } from "@bunnery/security";
import { captchaProviders, recaptcha } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;
// Unset in production: Google's own address.
const verifyUrl = env.RECAPTCHA_VERIFY_URL;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "login",
          when: { path: { equals: "/login" } },
          provider: "score",
          action: "login",
          minScore: 0.3,
          escalate: { below: 0.7, to: "checkbox" },
        },
      ],
    },
  },
  captcha: captchaProviders({
    score: recaptcha({
      version: 3,
      siteKey: env.RECAPTCHA_V3_SITE_KEY ?? "replace-me",
      secret: env.RECAPTCHA_V3_SECRET ?? "replace-me",
      verifyUrl,
    }),
    checkbox: recaptcha({
      version: 2,
      siteKey: env.RECAPTCHA_V2_SITE_KEY ?? "replace-me",
      secret: env.RECAPTCHA_V2_SECRET ?? "replace-me",
      verifyUrl,
    }),
  }),
  onSignal(event, _facts, _subject, detail) {
    const score = detail?.captchaScore ?? "none";
    console.log(`${event} (score ${score})`);
  },
});

const logIn = () => new Response("Welcome!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, logIn),
});

console.log(`Listening on ${server.url}`);
