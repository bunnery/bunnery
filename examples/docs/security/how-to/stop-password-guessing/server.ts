import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// What the login form sends.
interface Login {
  username: string;
  password: string;
}

const security = createSecurity({
  policy: {},
  identify: async (request) => {
    if (request.method !== "POST") return undefined;
    const body = await request.clone().json();
    const { username } = body as Login;
    return { username };
  },
});

async function login(request: Request) {
  const body = await request.json();
  const { username, password } = body as Login;
  if (username === "ada" && password === "correct horse") {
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
