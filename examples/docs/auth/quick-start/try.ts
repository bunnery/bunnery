const base = "http://localhost:3000";

async function post(path: string, body: object) {
  return await fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const email = "ada@example.com";
const password = "correct horse battery staple";

const up = await post("/sign-up/email", {
  name: "Ada",
  email,
  password,
});
console.log(`Sign up: ${up.status} ${up.statusText}`);

const signIn = await post("/sign-in/email", { email, password });
console.log(`Sign in: ${signIn.status} ${signIn.statusText}`);

// The session cookie, sent back as a browser would.
const cookie = signIn.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");

const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`With the cookie: ${me.status} ${await me.text()}`);

const stranger = await fetch(`${base}/me`);
const { status, statusText } = stranger;
console.log(`Without it: ${status} ${statusText}`);
