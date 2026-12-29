import { app } from "./server";

// A placeholder, never a real secret.
const password = "demo-password-not-a-real-secret";

const broken = [
  // A sign-in that lost its closing brace on the way.
  `{"user":"ada","password":"${password}"`,
  // One whose password is not quoted: a parser quotes it back.
  `{"user":"ada","password":${password}}`,
];
for (const body of broken) {
  const res = await app.fetch("/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  console.log("answer:", res.status);
}
