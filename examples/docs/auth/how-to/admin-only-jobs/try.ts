const base = "http://localhost:3000";
const json = { "content-type": "application/json" };
const password = "correct horse battery staple";

// Makes the account if it is new, signs in, and
// answers the session cookie.
async function signIn(name: string) {
  const email = `${name}@example.com`;
  await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ name, email, password }),
  });
  const response = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ email, password }),
  });
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

const queue = `${base}/admin/jobs/queues/jobs`;
for (const name of ["ada", "bob"]) {
  const cookie = await signIn(name);
  const look = await fetch(queue, { headers: { cookie } });
  const pause = await fetch(`${queue}/pause`, {
    method: "POST",
    headers: { ...json, cookie },
    body: "{}",
  });
  console.log(`${name}: look ${look.status}, pause ${pause.status}`);
}

const stranger = await fetch(queue);
console.log(`Nobody signed in: look ${stranger.status}`);
