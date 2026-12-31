const visits = [
  ["198.51.100.7", "/"],
  ["198.51.100.7", "/blog/hello"],
  ["198.51.100.7", "/admin"],
  ["198.51.100.7", "/admin/users"],
  ["198.51.100.7", "//Admin"],
  ["203.0.113.5", "/admin"],
];

for (const [address, path] of visits) {
  const url = `http://localhost:3000${path}`;
  const headers = { "X-Forwarded-For": address };
  const response = await fetch(url, { headers });
  await response.body?.cancel();
  console.log(`${address} ${path} ${response.status}`);
}

// What a refused visitor reads.
const admin = "http://localhost:3000/admin";
const refused = await fetch(admin, {
  headers: { "X-Forwarded-For": "198.51.100.7" },
});
console.log(await refused.text());
