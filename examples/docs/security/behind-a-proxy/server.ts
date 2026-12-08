import { createSecurity } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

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
