import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    limits: [
      // Every request: 20 a minute for each visitor.
      { id: "requests", limit: 20, window: "1m" },
      // The heavy routes: 20 a minute too, but each
      // search or export costs 5 of them.
      {
        id: "heavy",
        limit: 20,
        window: "1m",
        cost: 5,
        routes: ["/search", "/export"],
      },
    ],
  },
});

const app = (request: Request) => {
  const { pathname } = new URL(request.url);
  return new Response(`${pathname}: done\n`);
};

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, proxy),
});

console.log(`Listening on ${server.url}`);
