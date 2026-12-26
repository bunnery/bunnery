const base = "http://localhost:3000";
const json = { "content-type": "application/json" };
const ada = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};

// The app signs up once, then signs in. It keeps no
// cookie: it keeps the token from the answer's header.
await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: json,
  body: JSON.stringify(ada),
});
const signedIn = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: json,
  body: JSON.stringify(ada),
});
const token = signedIn.headers.get("set-auth-token") ?? "";
console.log(`Sign in: ${signedIn.status}`);
console.log(`Got a token: ${token.length > 0}`);

// Each call sends it in the Authorization header.
const bearer = { authorization: `Bearer ${token}` };
const me = await fetch(`${base}/me`, { headers: bearer });
console.log(`/me with it: ${me.status} ${await me.text()}`);

const none = await fetch(`${base}/me`);
console.log(`/me without it: ${none.status}`);

// Signing out ends the session the token stands for.
await fetch(`${base}/api/auth/sign-out`, {
  method: "POST",
  headers: bearer,
});
const after = await fetch(`${base}/me`, { headers: bearer });
console.log(`/me after signing out: ${after.status}`);
