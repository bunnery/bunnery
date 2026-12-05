import { authClient } from "./client";

const email = "ada@example.com";
const password = "correct horse battery staple";

const up = await authClient.post("/sign-up/email", {
  body: { name: "Ada", email, password },
});
if (up.ok) console.log(`Signed up: ${up.data.user.name}`);

const wrong = await authClient.post("/sign-in/email", {
  body: { email, password: "not my password" },
});
if (!wrong.ok) {
  console.log(`Refused: ${wrong.status} ${wrong.error.message}`);
}

const right = await authClient.post("/sign-in/email", {
  body: { email, password },
});
if (right.ok) console.log(`Signed in: ${right.data.user.email}`);
