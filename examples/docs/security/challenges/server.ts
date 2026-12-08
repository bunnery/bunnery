import { createSecurity } from "@bunnery/security";
import { challenges, powChallenge } from "@bunnery/security/challenge";
import { withSecurity } from "@bunnery/security/serve";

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
    provider: powChallenge({
      secret: "replace-me-with-32-random-characters",
    }),
    secret: "replace-me-with-32-other-characters",
  }),
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Signed up!")),
});

console.log(`Listening on ${server.url}`);
