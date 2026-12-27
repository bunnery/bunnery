import { z } from "zod";

const base = "http://localhost:3000";

// Signs a person up, then makes them a key, as your
// "API keys" settings page would.
async function keyFor(name: string) {
  const up = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name,
      email: `${name}@example.com`,
      password: "correct horse battery staple",
    }),
  });
  const cookie = up.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const made = await fetch(`${base}/api/auth/api-key/create`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: base,
      cookie,
    },
    body: JSON.stringify({ name: `${name}'s laptop` }),
  });
  const Made = z.object({ key: z.string() });
  const { key } = Made.parse(await made.json());
  return key;
}

async function report(key: string) {
  const answer = await fetch(`${base}/reports`, {
    headers: { "x-api-key": key },
  });
  const text = answer.ok ? await answer.text() : answer.statusText;
  return `${answer.status} ${text}`;
}

const ada = await keyFor("ada");
console.log(`Ada's key: ${ada.slice(0, 6)}…`);
for (let call = 1; call <= 4; call++) {
  console.log(`Ada, call ${call}: ${await report(ada)}`);
}

const bob = await keyFor("bob");
console.log(`Bob: ${await report(bob)}`);
console.log(`A made-up key: ${await report("myapp_nope")}`);
