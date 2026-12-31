import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

// Stand-in sessions: a real app reads its own.
const sessions = new Map([
  ["token-ada", "ada"],
  ["token-bob", "bob"],
]);

function userOf(request: Request) {
  const header = request.headers.get("authorization");
  const token = header?.replace("Bearer ", "") ?? "";
  return sessions.get(token);
}

const security = createSecurity({
  // Keys user ids in bans and logs. Use your own.
  secret: "replace-me-with-32-random-characters",
  policy: {},
  identify: (request: Request) => ({
    user: userOf(request),
  }),
});

function orders(request: Request) {
  return new Response(`Orders for ${userOf(request)}\n`);
}

const proxy = { trustProxy: "loopback" } as const;

const app = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, orders, proxy),
});

// The admin's server, reachable from this machine only.
const admin = Bun.serve({
  port: 4000,
  hostname: "127.0.0.1",
  routes: {
    "/ban/:user": {
      POST: (request) => {
        security.ban({
          user: request.params.user,
          duration: "1d",
          reason: "card fraud",
          by: "support",
        });
        return new Response("Banned\n");
      },
      DELETE: (request) => {
        const id = `user:${request.params.user}`;
        security.unban(id, { by: "support" });
        return new Response("Lifted\n");
      },
    },
    "/bans": () => {
      const lines = security
        .bans()
        .map((ban) => `${ban.reason} by ${ban.createdBy}`);
      return new Response(`${lines.join("\n")}\n`);
    },
  },
});

console.log(`Listening on ${app.url}`);
console.log(`Admin on ${admin.url}`);
