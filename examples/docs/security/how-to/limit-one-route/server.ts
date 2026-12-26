import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    internal: false,
    limits: [
      {
        id: "login",
        limit: 3,
        window: "1m",
        routes: ["POST /login"],
      },
      {
        id: "search",
        limit: 5,
        window: "1m",
        routes: ["GET /search"],
      },
      // Every other route of the API: /api/orders, ...
      {
        id: "api",
        limit: 8,
        window: "1m",
        routes: ["/api/*"],
      },
    ],
  },
});

const app = () => new Response("OK\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app),
});

console.log(`Listening on ${server.url}`);
