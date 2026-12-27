import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Body = z.object({ email: z.email() });

function isReset(request: Request) {
  return new URL(request.url).pathname === "/reset";
}

// Marks the route, so the "reset" limits apply to it.
function profile(request: Request) {
  return isReset(request) ? "reset" : undefined;
}

const security = createSecurity({
  // No limits written: marking the route "reset" turns
  // on the reset presets.
  policy: {},
  // The inbox the link goes to, keyed by its HMAC.
  identify: async (request) => {
    if (!isReset(request)) return undefined;
    const copy = request.clone();
    const { email } = Body.parse(await copy.json());
    return { destination: email };
  },
  secret: "replace-me-with-32-random-characters",
});

async function app(request: Request) {
  const { email } = Body.parse(await request.json());
  // Your mailer sends the link to `email` here. The answer
  // is the same whether the account exists or not.
  console.log(`link sent to ${email}`);
  const text = "If the account exists, we sent a link\n";
  return new Response(text);
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, {
    trustProxy: "loopback",
    profile,
  }),
});

console.log(`Listening on ${server.url}`);
