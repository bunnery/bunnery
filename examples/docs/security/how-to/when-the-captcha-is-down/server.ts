import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

const env = Bun.env;

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          // Better a message unchecked than none.
          id: "contact",
          when: { path: { equals: "/contact" } },
          provider: "turnstile",
          onUnavailable: "open",
        },
        {
          // Refuse while nobody can check the token.
          id: "signup",
          when: { path: { equals: "/signup" } },
          provider: "turnstile",
        },
      ],
    },
  },
  captcha: captchaProviders(
    {
      turnstile: turnstile({
        siteKey: env.TURNSTILE_SITE_KEY ?? "replace-me",
        secret: env.TURNSTILE_SECRET ?? "replace-me",
        // Unset in production: Cloudflare's own address.
        verifyUrl: env.TURNSTILE_VERIFY_URL,
      }),
    },
    // Down after 3 failed calls in a row, for a minute.
    { breaker: { failures: 3, cooldown: "1m" } },
  ),
});

function answer(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname !== "/status") {
    return new Response("Thank you!\n");
  }
  const captcha = security.status().captcha;
  const [provider] = captcha?.providers ?? [];
  return Response.json({ turnstile: provider?.state });
}

const options = { captcha: { body: true } };

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, answer, options),
});

console.log(`Listening on ${server.url}`);
