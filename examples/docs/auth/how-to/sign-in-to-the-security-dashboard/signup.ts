const url = "http://localhost:3000/api/auth/sign-up/email";
const password = "correct horse battery staple";

for (const name of ["Ada", "Bob"]) {
  const email = `${name.toLowerCase()}@example.com`;
  const answer = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, email, password }),
  });
  console.log(`${name} signed up: ${answer.status}`);
}
