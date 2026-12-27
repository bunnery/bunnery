import { createSecurity } from "@bunnery/security";
import { captchaProviders, friendlyCaptcha } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "contact",
          when: { path: { equals: "/contact" } },
          provider: "friendly",
          // Its own advice: accept while it is down.
          onUnavailable: "open",
        },
      ],
    },
  },
  captcha: captchaProviders({
    friendly: friendlyCaptcha({
      siteKey: env.FRC_SITE_KEY ?? "replace-me",
      apiKey: env.FRC_API_KEY ?? "replace-me",
      // Puzzles served and tokens checked in the EU.
      endpoint: "eu",
      // Unset in production: the real address.
      verifyUrl: env.FRC_VERIFY_URL,
    }),
  }),
});

const thanks = () => new Response("Thank you!\n");
const options = { captcha: { body: true } };

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, thanks, options),
});

console.log(`Listening on ${server.url}`);
