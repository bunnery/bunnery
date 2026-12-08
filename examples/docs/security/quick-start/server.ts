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
    ],
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Welcome!\n")),
});

console.log(`Listening on ${server.url}`);
