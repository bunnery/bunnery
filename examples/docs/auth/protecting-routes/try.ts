const base = "http://localhost:3000";
let cookie = "";

async function open(path: string) {
  const response = await fetch(`${base}${path}`, {
    headers: { cookie },
  });
  const { status, statusText } = response;
  console.log(`${path}: ${status} ${statusText}`);
}

await open("/");
await open("/account");

const up = await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
  }),
});
cookie = up.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
console.log("Signed up as Ada");

await open("/");
await open("/account");
