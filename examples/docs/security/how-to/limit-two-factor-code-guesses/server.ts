import { createSecurity } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Body = z.object({
  user: z.string(),
  code: z.string(),
});

// The code this guide treats as right. Yours comes from
// the user's authenticator.
const rightCode = "424242";

function isCode(request: Request) {
  return new URL(request.url).pathname === "/2fa";
}

// Marks the route, so the "mfa" limits apply to it.
function profile(request: Request) {
  return isCode(request) ? "mfa" : undefined;
}

const security = createSecurity({
  // No limits written: marking the route "mfa" turns on
  // the second-factor presets.
  policy: {},
  // Whose code it is. Your app takes it from the session
  // the password step started.
  identify: async (request) => {
    if (!isCode(request)) return undefined;
    const copy = request.clone();
    const { user } = Body.parse(await copy.json());
    return { user };
  },
});

async function app(request: Request) {
  const { code } = Body.parse(await request.json());
  // Your app checks the code against the account's
  // authenticator here.
  if (code === rightCode) {
    return new Response("Signed in\n");
  }
  // A wrong code: tell the engine, so it counts.
  const facts = requestSecurity(request)?.facts;
  if (facts) await security.signal(facts, "mfa.failure");
  return new Response("Wrong code\n", { status: 401 });
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, {
    trustProxy: "loopback",
    profile,
  }),
});

console.log(`Listening on ${server.url}`);
