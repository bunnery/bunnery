import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({
  policy: {
    deception: {
      // Pages your app never has: only a scanner asks.
      honeypots: { paths: ["/wp-login.php", "/.env"] },
    },
  },
});

function app(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === "/") return new Response("Welcome!\n");
  return new Response("Not found\n", { status: 404 });
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
