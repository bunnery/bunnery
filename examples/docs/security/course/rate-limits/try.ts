// Six visitors guess ada's password, one guess each.
// Then bob logs in.
const logins = [
  ["198.51.100.1", "ada", "a1"],
  ["198.51.100.2", "ada", "a2"],
  ["198.51.100.3", "ada", "a3"],
  ["198.51.100.4", "ada", "a4"],
  ["198.51.100.5", "ada", "a5"],
  ["198.51.100.6", "ada", "a6"],
  ["198.51.100.6", "bob", "battery staple"],
];

for (const [from, username, password] of logins) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers: { "X-Forwarded-For": from },
    body: JSON.stringify({ username, password }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${from} as ${username}: ${answer}`);
}
