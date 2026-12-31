const base = "http://localhost:3000";
const password = "correct horse battery staple";

/** Signs up, and returns the session cookie. */
async function signUp(name: string, email: string) {
  const answer = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
  return answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function stats(who: string, cookie = "") {
  const answer = await fetch(`${base}/admin/stats`, { headers: { cookie } });
  console.log(`${who}: ${answer.status} ${await answer.text()}`);
}

await stats("nobody");
await stats("Grace", await signUp("Grace", "grace@example.com"));
await stats("Ada", await signUp("Ada", "ada@example.com"));
