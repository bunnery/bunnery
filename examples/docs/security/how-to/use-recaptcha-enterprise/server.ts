import { createSecurity } from "@bunnery/security";
import {
  captchaProviders,
  recaptchaEnterprise,
} from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "login",
          when: { path: { equals: "/login" } },
          provider: "enterprise",
          action: "login",
          minScore: 0.5,
        },
      ],
    },
  },
  captcha: captchaProviders({
    enterprise: recaptchaEnterprise({
      siteKey: env.RECAPTCHA_SITE_KEY ?? "replace-me",
      project: env.RECAPTCHA_PROJECT ?? "replace-me",
      apiKey: env.RECAPTCHA_API_KEY ?? "replace-me",
      // Unset in production: Google's own address.
      verifyUrl: env.RECAPTCHA_VERIFY_URL,
    }),
  }),
  onSignal(event, _facts, _subject, detail) {
    const score = detail?.captchaScore ?? "none";
    const why = detail?.captchaReason;
    const reason = why ? `, ${why}` : "";
    console.log(`${event} (score ${score}${reason})`);
  },
});

const logIn = () => new Response("Welcome!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, logIn),
});

console.log(`Listening on ${server.url}`);
