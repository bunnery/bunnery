const url = "http://localhost:3000/api/auth/sign-up/email";
const password = "correct horse battery staple";

// What better-auth answers: the user, or the fields refused.
interface Answer {
  code?: string;
  fields: { name: string; message: string }[];
  user: { plan: string; seats: number; handle: string };
}

async function signUp(email: string, fields: object) {
  const person = { name: "Ada", email, password };
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...person, ...fields }),
  });
  const body = (await response.json()) as Answer;
  return { status: response.status, body };
}

// Every wrong field at once.
const wrong = await signUp("ada@example.com", {
  company: "A",
  plan: "gold",
  seats: 0,
  handle: "Ada L",
});
console.log(`Wrong values: ${wrong.status} ${wrong.body.code}`);
for (const field of wrong.body.fields) {
  console.log(`  ${field.name}: ${field.message}`);
}

// Right values. plan is left out, so it starts as "free".
const right = await signUp("ada@example.com", {
  company: "Example Org",
  seats: 5,
  handle: "ada-l",
});
const { plan, seats, handle } = right.body.user;
console.log(`Right values: ${right.status}`);
console.log(`  ${JSON.stringify({ plan, seats, handle })}`);

// Someone else asks for the same handle.
const taken = await signUp("grace@example.com", {
  handle: "ada-l",
});
console.log(`Same handle: ${taken.status}`);
console.log(`  ${taken.body.fields[0].message}`);
