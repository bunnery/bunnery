import { createSecurity } from "@bunnery/security";
import { challenges, powChallenge } from "@bunnery/security/challenge";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

const secret = "replace-me-with-32-random-characters";

const security = createSecurity({
  policy: {
    internal: false,
    botSignals: {
      challengeAt: 2,
      browserPaths: ["/app/**"],
      weights: { headlessUserAgent: 2 },
    },
  },
  challenge: challenges({
    provider: powChallenge({ secret }),
    secret,
  }),
});

function app(request: Request) {
  const risk = requestSecurity(request)?.decision?.risk;
  return new Response(`Welcome (risk ${risk})\n`);
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app),
});

console.log(`Listening on ${server.url}`);
