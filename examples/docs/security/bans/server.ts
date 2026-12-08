import { createSecurity } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    countedRules: [
      {
        id: "wrong-password",
        event: "auth.failure",
        threshold: 3,
        window: "15m",
        duration: "1h",
      },
    ],
  },
});

interface Login {
  password: string;
}

async function login(request: Request) {
  const { password } = (await request.json()) as Login;
  if (password === "correct horse") {
    return new Response("Welcome!\n");
  }
  const facts = requestSecurity(request)?.facts;
  if (facts) await security.signal(facts, "auth.failure");
  return new Response("Wrong password\n", { status: 401 });
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, login, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
