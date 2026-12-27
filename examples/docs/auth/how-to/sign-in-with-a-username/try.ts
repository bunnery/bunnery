import { z } from "zod";

const base = "http://localhost:3000/api/auth";
const password = "correct horse battery staple";

async function post(path: string, body: object) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const Answer = z.object({ code: z.string().optional() });
  const { code } = Answer.parse(await response.json());
  return `${response.status}${code ? ` ${code}` : ""}`;
}

// Each person picks a username as they sign up.
function signUp(name: string) {
  const email = `${name}@example.com`;
  return post("/sign-up/email", {
    name,
    email,
    password,
    username: name,
  });
}

const signIn = (name: string, pass: string) =>
  post("/sign-in/username", { username: name, password: pass });

await signUp("ada");
await signUp("bob");
console.log(`Sign up as "no": ${await signUp("no")}`);
console.log(`Ada signs in: ${await signIn("ada", password)}`);

// Someone guesses Ada's password, four times.
for (let guess = 1; guess <= 4; guess++) {
  const answer = await signIn("ada", `guess ${guess}`);
  console.log(`Guess ${guess} for ada: ${answer}`);
}

// Bob signs in from the same computer.
console.log(`Bob signs in: ${await signIn("bob", password)}`);
