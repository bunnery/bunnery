const visitors = [
  "203.0.113.5",
  "198.51.100.7",
  "198.51.100.7",
  "192.0.2.44",
  "192.0.2.44",
];

for (const address of visitors) {
  const response = await fetch("http://localhost:3000/", {
    headers: { "X-Forwarded-For": address },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address}: ${answer}`);
}
