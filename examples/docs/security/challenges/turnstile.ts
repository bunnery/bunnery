import { createSecurity } from "@kingsleyweb/bun-security";
import { challenges, turnstile } from "@kingsleyweb/bun-security/challenge";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({
  policy: {
    requestRules: {
      rules: [
        {
          id: "prove-it-on-signup",
          when: { path: { prefix: "/signup" } },
          action: "challenge",
        },
      ],
    },
  },
  challenge: challenges({
    provider: turnstile({
      siteKey: Bun.env.TURNSTILE_SITE_KEY!,
      secret: Bun.env.TURNSTILE_SECRET!,
    }),
    secret: Bun.env.CLEARANCE_SECRET!,
  }),
});

Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Signed up!")),
});
