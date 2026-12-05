const base = "http://localhost:3000";
const account = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};

async function post(path: string, body: object) {
  return await fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Sign in, or make the account the first time.
let answer = await post("/sign-in/email", account);
if (answer.status === 401) {
  answer = await post("/sign-up/email", account);
}
const cookie = answer.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");

const page = await fetch(`${base}/admin`, { headers: { cookie } });
console.log(`/admin: ${page.status} ${page.statusText}`);
console.log(await page.text());
