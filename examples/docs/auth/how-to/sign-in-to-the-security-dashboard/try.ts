const base = "http://localhost:3000";
const password = "correct horse battery staple";

// Signs in, and returns the cookie a browser would keep.
async function signIn(email: string) {
  const answer = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return answer.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

const people = {
  Ada: await signIn("ada@example.com"),
  Bob: await signIn("bob@example.com"),
  Nobody: "",
};

for (const [who, cookie] of Object.entries(people)) {
  const headers = { cookie };
  const page = await fetch(`${base}/security/`, { headers });
  const services = await fetch(`${base}/security-api/services`, {
    headers,
  });
  const me = await fetch(`${base}/security-api/operators/me`, {
    headers,
  });
  const { name } = me.ok
    ? ((await me.json()) as { name: string })
    : { name: "-" };
  console.log(
    `${who}: dashboard ${page.status}, services ${services.status},` +
      ` named ${name}`,
  );
}
