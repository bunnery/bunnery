import { createSecurity } from "@kingsleyweb/bun-security";
import { requestSecurity } from "@kingsleyweb/bun-security/http";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({
  policy: {
    limits: [{ id: "visits", limit: 2, window: "1m" }],
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(
    security,
    (request) => {
      const visitor = requestSecurity(request)?.facts?.client;
      return new Response(`Hello, ${visitor}\n`);
    },
    { trustProxy: "loopback" },
  ),
});

console.log(`Listening on ${server.url}`);
