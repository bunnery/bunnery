// A visitor from the blocked range opens the home page.
const blocked = await fetch("http://localhost:3000/", {
  headers: { "X-Forwarded-For": "203.0.113.5" },
});
const refusal = `${blocked.status} ${blocked.statusText}`;
console.log(`203.0.113.5: ${refusal}`);

// Your office mistypes a password five times.
for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers: { "X-Forwarded-For": "192.0.2.10" },
    body: JSON.stringify({ username: "bob", password: "oops" }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`192.0.2.10, attempt ${attempt}: ${answer}`);
}
