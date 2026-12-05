import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({
  policy: {
    lists: [
      { ip: "203.0.113.0/24", action: "block" },
      { ip: "198.51.100.7", action: "allow" },
    ],
    limits: [{ id: "visits", limit: 1, window: "1m" }],
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Welcome!\n"), {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
