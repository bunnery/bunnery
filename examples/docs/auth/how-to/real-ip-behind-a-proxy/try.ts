const base = "http://localhost:3000";

// What a proxy adds: the address the visitor came from.
const headers = {
  "content-type": "application/json",
  "x-forwarded-for": "203.0.113.7",
};

const account = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};
await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers,
  body: JSON.stringify(account),
});

const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers,
  body: JSON.stringify(account),
});

// The session cookie, sent back as a browser would.
const cookie = signIn.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");

const session = await fetch(`${base}/session`, {
  headers: { cookie },
});
console.log(await session.text());
