import { z } from "zod";

const url = "http://localhost:3000/api/auth/sign-up/email";
const password = "correct horse battery staple";

// What better-auth answers: the fields refused, or the user.
const Refused = z.object({
  code: z.string(),
  fields: z.array(z.object({ name: z.string(), message: z.string() })),
});
const Created = z.object({
  user: z.object({
    plan: z.string(),
    seats: z.number(),
    handle: z.string(),
  }),
});

async function signUp(email: string, fields: object) {
  const person = { name: "Ada", email, password };
  return await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...person, ...fields }),
  });
}

// Every wrong field at once.
const wrong = await signUp("ada@example.com", {
  company: "A",
  plan: "gold",
  seats: 0,
  handle: "Ada L",
});
const refused = Refused.parse(await wrong.json());
console.log(`Wrong values: ${wrong.status} ${refused.code}`);
for (const field of refused.fields) {
  console.log(`  ${field.name}: ${field.message}`);
}

// Right values. plan is left out, so it starts as "free".
const right = await signUp("ada@example.com", {
  company: "Example Org",
  seats: 5,
  handle: "ada-l",
});
const { user } = Created.parse(await right.json());
const { plan, seats, handle } = user;
console.log(`Right values: ${right.status}`);
console.log(`  ${JSON.stringify({ plan, seats, handle })}`);

// Someone else asks for the same handle.
const taken = await signUp("grace@example.com", {
  handle: "ada-l",
});
console.log(`Same handle: ${taken.status}`);
const [first] = Refused.parse(await taken.json()).fields;
console.log(`  ${first?.message}`);
