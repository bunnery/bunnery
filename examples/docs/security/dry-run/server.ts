import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({
  policy: {
    lists: [
      {
        ip: "203.0.113.0/24",
        action: "block",
        mode: "dryRun",
      },
    ],
  },
  onDecision: (decision) => {
    for (const hit of decision.hits) {
      if (hit.wouldHaveBeen) {
        const who = decision.subject.ip;
        console.log(`Would ${hit.wouldHaveBeen} ${who}`);
      }
    }
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Hi!\n"), {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
