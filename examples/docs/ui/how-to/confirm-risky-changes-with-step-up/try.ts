import { z } from "zod";

const site = "http://localhost:3000";
const json = { "content-type": "application/json", origin: site };
const sessionCookie = (answer: Response) =>
  answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .find((pair) => pair.startsWith("better-auth.session_token=")) ?? "";

// Ada signs in.
const signedIn = await fetch(`${site}/api/auth/sign-in/email`, {
  method: "POST",
  headers: json,
  body: JSON.stringify({
    email: "ada@example.com",
    password: "correct-horse-battery",
  }),
});
let cookie = sessionCookie(signedIn);

// A risky change: give Grace a role. The dashboard sends the same.
const giveRole = (operator: string) =>
  fetch(`${site}/admin/security-api/role-bindings`, {
    method: "POST",
    headers: { ...json, cookie, "x-bun-security-csrf": "1" },
    body: JSON.stringify({ operator, role: "viewer", scope: "global" }),
  });
console.log(`Just signed in: ${(await giveRole("grace")).status}`);

// Later, the session is older than the step-up allows.
await Bun.sleep(6_000);
const refused = await giveRole("linus");
const problem = z.object({ code: z.string(), stepUpUrl: z.string() });
const { code, stepUpUrl } = problem.parse(await refused.json());
console.log(`Later: ${refused.status} ${code}, confirm at ${stepUpUrl}`);

// What the step-up page does: the password again, a fresh session.
const confirmed = await fetch(`${site}/api/auth-step-up/password`, {
  method: "POST",
  headers: { ...json, cookie },
  body: JSON.stringify({ password: "correct-horse-battery" }),
});
console.log(`Password again: ${await confirmed.text()}`);
cookie = sessionCookie(confirmed);
console.log(`After the step-up: ${(await giveRole("linus")).status}`);
