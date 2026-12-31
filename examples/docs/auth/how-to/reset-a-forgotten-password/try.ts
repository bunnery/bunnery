const base = "http://localhost:3000/api/auth";
const email = "ada@example.com";

async function post(path: string, body: object) {
  return await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

await post("/sign-up/email", {
  name: "Ada",
  email,
  password: "the password Ada forgot",
});

// 1. Ada asks for a link on the "Forgot password?" page.
const ask = { email, redirectTo: "/new-password" };
const asked = await post("/request-password-reset", ask);
console.log(`Ask for a link: ${asked.status}`);

// 2. She opens it: better-auth sends her to your page.
const link = await Bun.file("mail.txt").text();
const opened = await fetch(link, { redirect: "manual" });
const page = new URL(opened.headers.get("location") ?? "");
console.log(`The link opens: ${page.pathname}?token=…`);

// 3. Your page sends the new password with the token.
const token = page.searchParams.get("token");
const newPassword = "a new password Ada will keep";
const reset = await post("/reset-password", {
  newPassword,
  token,
});
console.log(`Set the new password: ${reset.status}`);

const old = await post("/sign-in/email", {
  email,
  password: "the password Ada forgot",
});
console.log(`Old password: ${old.status}`);
const now = await post("/sign-in/email", {
  email,
  password: newPassword,
});
console.log(`New password: ${now.status}`);

// Someone asks for links to Ada's inbox again and again.
const answers: number[] = [];
for (let i = 0; i < 3; i++) {
  answers.push((await post("/request-password-reset", ask)).status);
}
console.log(`Three more links: ${answers.join(", ")}`);
