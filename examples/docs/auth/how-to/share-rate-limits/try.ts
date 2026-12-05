// Two servers, sharing one count.
const servers = ["http://localhost:3000", "http://localhost:4000"];

for (let attempt = 1; attempt <= 4; attempt++) {
  const server = servers[(attempt - 1) % 2];
  const response = await fetch(`${server}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "ada@example.com",
      password: `guess number ${attempt}`,
    }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`Guess ${attempt} at ${server}: ${answer}`);
}
