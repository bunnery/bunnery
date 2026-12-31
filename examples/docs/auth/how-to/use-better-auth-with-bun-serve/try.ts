const base = "http://127.0.0.1:3000";

// A visitor who claims another address, to dodge limits.
const forged = { "x-bun-auth-client-ip": "203.0.113.7" };

const up = await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { "content-type": "application/json", ...forged },
  body: JSON.stringify({
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
  }),
});
console.log(`Sign up: ${up.status} ${up.statusText}`);

const cookie = up.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");

const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`/me: ${me.status} ${await me.text()}`);

const home = await fetch(`${base}/`);
console.log(`/: ${home.status} ${await home.text()}`);

const other = await fetch(`${base}/nowhere`);
console.log(`/nowhere: ${other.status}`);
