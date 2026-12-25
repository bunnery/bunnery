import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";

// What the login form sends.
interface Login {
  username: string;
  password: string;
}

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "login",
          profile: "login",
          provider: "pow",
          require: { afterFailures: 2, window: "15m", for: "15m" },
        },
      ],
    },
  },
  captcha: captchaProviders({
    pow: powChallenge({
      secret: "replace-me-with-32-random-characters",
    }),
  }),
});

async function login(request: Request) {
  const { username, password } = (await request.json()) as Login;
  if (username === "ada" && password === "correct horse") {
    return new Response("Welcome!");
  }
  // Tell @bunnery/security the sign-in failed.
  const facts = requestSecurity(request)?.facts;
  if (facts) await security.signal(facts, "auth.failure");
  return new Response("Login failed", { status: 401 });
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
    captcha: { body: true },
  }),
});

console.log(`Listening on ${server.url}`);
