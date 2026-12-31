import { z } from "zod";

const base = "http://localhost:3000";
const password = "correct horse battery staple";

// The part of a Problem Details body a client acts on.
const Problem = z.object({ code: z.string(), detail: z.string() });

/** Signs up, and returns the session cookie. */
async function signUp(name: string, email: string) {
  const answer = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
  return answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function stats(who: string, cookie = "") {
  const answer = await fetch(`${base}/admin/stats`, { headers: { cookie } });
  const type = answer.headers.get("content-type");
  if (answer.ok) {
    console.log(`${who}: ${answer.status} ${await answer.text()}`);
    return;
  }
  const { code, detail } = Problem.parse(await answer.json());
  console.log(`${who}: ${answer.status} ${type}`);
  console.log(`  code ${code}: ${detail}`);
  console.log(`  cache-control ${answer.headers.get("cache-control")}`);
}

await stats("nobody");
await stats("customer", await signUp("Customer", "customer@example.com"));
await stats("admin", await signUp("Admin", "admin@example.com"));
