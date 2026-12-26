const visits = [
  ["192.0.2.7", "POST", "/login"],
  ["192.0.2.7", "GET", "/pricing"],
  ["203.0.113.9", "POST", "/login"],
];

for (const [from, method, path] of visits) {
  const response = await fetch(`http://localhost:3000${path}`, {
    method,
    // Stands in for the visitor's address, as a proxy sends it.
    headers: { "X-Forwarded-For": from },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${from} ${method} ${path}: ${answer}`);
}
