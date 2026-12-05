const attempts = [
  ["203.0.113.5", "letmein"],
  ["203.0.113.5", "123456"],
  ["203.0.113.5", "password"],
  ["203.0.113.5", "correct horse"],
  ["198.51.100.7", "correct horse"],
];

for (const [address, password] of attempts) {
  const response = await fetch("http://localhost:3000/login", {
    method: "POST",
    headers: { "X-Forwarded-For": address },
    body: JSON.stringify({ password }),
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address}, "${password}": ${answer}`);
}
