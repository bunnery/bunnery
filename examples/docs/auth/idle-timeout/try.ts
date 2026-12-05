import type { SessionStateDto } from "@kingsleyweb/bun-security/control/contract";

const base = "http://localhost:3000";

const up = await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
  }),
});
const cookie = up.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
console.log(`Signed up: ${up.status}`);

async function showIdle() {
  const response = await fetch(`${base}/security-api/session`, {
    headers: { cookie },
  });
  if (!response.ok) return console.log(`Idle: ${response.status}`);
  const { idle } = (await response.json()) as SessionStateDto;
  if (!idle) return console.log("Idle: no timeout");
  const minutes = idle.remainingMs / 60_000;
  console.log(`Idle: ${idle.state}, ${minutes} minutes left`);
}

await showIdle();

// What the security admin does when the time is up.
const end = await fetch(`${base}/security-api/session/end`, {
  method: "POST",
  headers: { cookie, origin: base, "x-bun-security-csrf": "1" },
});
console.log(`Ended: ${end.status}`);

const session = await fetch(`${base}/api/auth/get-session`, {
  headers: { cookie },
});
console.log(`better-auth session: ${await session.text()}`);

await showIdle();
