import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    presets: {
      // Ships in dry run: ban the scanner for real.
      not_found_per_minute: "enforce",
      // This app has no signed-in users.
      "per-user": false,
    },
    limits: [
      // Same id as the preset: replaces its 600 a minute.
      {
        id: "per-ip",
        limit: 5,
        window: "1m",
        key: ["ip", "route"],
      },
    ],
  },
});

function app(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return new Response("Home\n");
  return new Response("Not found\n", { status: 404 });
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, {
    trustProxy: "loopback",
    // Every 404 here means no such page.
    routeNotFound: true,
  }),
});

console.log(`Listening on ${server.url}`);
