import { createSecurity } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Login = z.object({
  username: z.string(),
  password: z.string(),
  code: z.string().optional(),
});

// A stand-in for your accounts table. The code is what
// Ada's authenticator app shows.
const accounts = new Map([
  ["ada", { password: "correct horse", code: "424242" }],
]);

const security = createSecurity({
  secret: "replace-me-with-32-random-characters",
  policy: {
    profiles: {
      login: {
        // Five addresses failing one account, to see it
        // work. The default is ten in an hour.
        distinctAddresses: { stepUpAt: 5 },
      },
    },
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
  const account = accounts.get(body.username);
  if (account?.password !== body.password) {
    return new Response("Login failed\n", { status: 401 });
  }
  const tags = requestSecurity(request)?.decision?.tags;
  const attacked = tags?.includes("step-up") === true;
  if (attacked && body.code !== account.code) {
    const ask = "Enter the code from your authenticator\n";
    return new Response(ask, { status: 401 });
  }
  return new Response("Welcome!\n");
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
