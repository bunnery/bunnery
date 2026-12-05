const visits = [
  ["203.0.113.5", "/"],
  ["203.0.113.5", "/wp-login.php"],
  ["203.0.113.5", "/"],
  ["198.51.100.7", "/"],
];

for (const [address, path] of visits) {
  const url = `http://localhost:3000${path}`;
  const response = await fetch(url, {
    headers: { "X-Forwarded-For": address },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${address} ${path}: ${answer}`);
}
