import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Login = z.object({
  username: z.string(),
  password: z.string(),
});

// A stand-in for your accounts table.
const passwords = new Map([["ada", "correct horse"]]);

const security = createSecurity({
  secret: "replace-me-with-32-random-characters",
  policy: {
    // Ships in dry run: it only records what it would do.
    presets: { "login.failure-rate": "enforce" },
  },
  identify: async (request) => {
    if (request.method !== "POST") return undefined;
    const copy = request.clone();
    const { username } = Login.parse(await copy.json());
    return { username };
  },
});

async function login(request: Request) {
  const body = Login.parse(await request.json());
  if (passwords.get(body.username) === body.password) {
    return new Response("Welcome!\n");
  }
  return new Response("Login failed\n", { status: 401 });
}

// Which routes are sign-ins.
function profile(request: Request) {
  const { pathname } = new URL(request.url);
  return pathname === "/login" ? "login" : undefined;
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, login, {
    trustProxy: "loopback",
    profile,
  }),
});

console.log(`Listening on ${server.url}`);
