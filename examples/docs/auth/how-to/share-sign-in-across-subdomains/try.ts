const base = "http://localhost:3000/api/auth";
const ada = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};

// Sign up, as the page on app.example.com would.
const answer = await fetch(`${base}/sign-up/email`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: "https://app.example.com",
  },
  body: JSON.stringify(ada),
});
console.log(`Sign up: ${answer.status}`);

// Print each cookie's name and settings, not its value.
for (const line of answer.headers.getSetCookie()) {
  const [pair = "", ...settings] = line.split("; ");
  const name = pair.split("=")[0];
  console.log(`${name}: ${settings.join("; ")}`);
}

// A call that carries the cookie must come from a
// trusted origin. Two origins try to rename Ada.
const cookie = answer.headers
  .getSetCookie()
  .map((line) => line.split(";")[0])
  .join("; ");
for (const origin of [
  "https://admin.example.com",
  "https://elsewhere.example.net",
]) {
  const update = await fetch(`${base}/update-user`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      origin,
    },
    body: JSON.stringify({ name: "Ada L." }),
  });
  console.log(`Update from ${origin}: ${update.status}`);
}
