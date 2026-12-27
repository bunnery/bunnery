import { createSecurity, SecurityRefusal } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const SignUp = z.object({
  email: z.string(),
  password: z.string(),
});

// A stand-in for a list of leaked passwords.
const leaked = new Set<string>();
for (const password of ["Password123!", "qwerty123"]) {
  leaked.add(password);
}

const tryAgain = "This password has leaked. Pick another.";

const security = createSecurity({
  policy: {},
  breachedPassword: (password) => leaked.has(password),
});

async function app(request: Request) {
  const body = SignUp.parse(await request.json());
  const { email, password } = body;
  const facts = requestSecurity(request)?.facts;
  try {
    await security.check(facts, "password", password);
  } catch (error) {
    if (!(error instanceof SecurityRefusal)) throw error;
    const body = { code: error.code, message: tryAgain };
    return Response.json(body, { status: 400 });
  }
  // Hash the password and create the account here.
  return new Response(`Welcome, ${email}!\n`);
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app),
});

console.log(`Listening on ${server.url}`);
