import { solvePowChallenge } from "@bunnery/security/challenge";
import { z } from "zod";

// What a CAPTCHA refusal holds: the proof of work's puzzle.
const Puzzle = z.object({
  algorithm: z.literal("SHA-256"),
  challenge: z.string(),
  maxnumber: z.number(),
  salt: z.string(),
  signature: z.string(),
});
const Refusal = z.object({
  code: z.string(),
  captcha: z.object({
    providers: z.array(z.object({ data: Puzzle })),
  }),
});

const base = "http://localhost:3000/api/auth";
const password = "correct horse battery staple";

function post(path: string, body: object, token = "") {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) headers["x-captcha-response"] = token;
  return fetch(`${base}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const signIn = (email: string, pass: string, token = "") =>
  post("/sign-in/email", { email, password: pass }, token);

for (const name of ["ada", "bob"]) {
  const email = `${name}@example.com`;
  await post("/sign-up/email", { name, email, password });
}

// Two wrong passwords for Ada's account.
for (const guess of ["123456", "letmein"]) {
  const answer = await signIn("ada@example.com", guess);
  console.log(`Ada, ${guess}: ${answer.status}`);
}

// Now Ada's account needs a CAPTCHA, even with the
// right password.
const asked = await signIn("ada@example.com", password);
const refusal = Refusal.parse(await asked.json());
console.log(`Ada, right password: ${asked.status}`);
console.log(`  code: ${refusal.code}`);

// Bob signs in from the same computer, with no puzzle.
const bob = await signIn("bob@example.com", password);
console.log(`Bob: ${bob.status}`);

// Ada's page solves the puzzle and sends the token.
const [widget] = refusal.captcha.providers;
if (!widget) throw new Error("no widget offered");
const token = solvePowChallenge(widget.data) ?? "";
const solved = await signIn("ada@example.com", password, token);
console.log(`Ada, with the token: ${solved.status}`);

// A token is good once.
const again = await signIn("ada@example.com", password, token);
console.log(`Ada, the same token again: ${again.status}`);
