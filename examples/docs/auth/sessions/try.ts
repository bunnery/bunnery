const base = "http://localhost:3000";
let cookie = "";

async function open(path: string) {
  const response = await fetch(`${base}${path}`, {
    headers: { cookie },
  });
  console.log(`${path}: ${await response.text()}`);
}

async function post(path: string, body: object) {
  const response = await fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: {
      cookie,
      origin: base,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  console.log(`${path}: ${response.status} ${response.statusText}`);
  return response;
}

await open("/");

const up = await post("/sign-up/email", {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
});
cookie = up.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");

await open("/");
await open("/session");

await post("/sign-out", {});
await open("/");
await open("/session");
