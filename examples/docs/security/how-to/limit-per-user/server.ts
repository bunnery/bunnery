import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    limits: [
      // Each account: 3 requests a minute.
      {
        id: "per-user",
        key: "user",
        limit: 3,
        window: "1m",
      },
      // Each team, all its accounts together: 5.
      {
        id: "per-team",
        key: "tenant",
        limit: 5,
        window: "1m",
      },
    ],
  },
  // Who is calling. Your sign-in sets these; here,
  // two headers stand in for a session.
  identify: (request) => ({
    user: request.headers.get("x-user") ?? undefined,
    tenant: request.headers.get("x-team") ?? undefined,
  }),
});

const app = () => new Response("OK\n");

const options = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, options),
});

console.log(`Listening on ${server.url}`);
