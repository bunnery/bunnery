import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

// The block ends 30 days from when the server starts.
const month = 30 * 24 * 60 * 60 * 1000;
const until = new Date(Date.now() + month).toISOString();

const security = createSecurity({
  policy: {
    lists: [
      {
        ip: "198.51.100.0/24",
        action: "block",
        paths: ["/admin"],
        expiresAt: until,
        reason: "brute force on the admin login",
      },
    ],
  },
});

function app(request: Request) {
  const { pathname } = new URL(request.url);
  return new Response(`You reached ${pathname}\n`);
}

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, proxy),
});

console.log(`Listening on ${server.url}`);
