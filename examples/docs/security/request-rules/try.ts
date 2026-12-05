const requests = [
  { path: "/", agent: "Mozilla/5.0" },
  { path: "/.env", agent: "Mozilla/5.0" },
  { path: "/app/.env.local", agent: "Mozilla/5.0" },
  { path: "/", agent: "sqlmap/1.8" },
];

for (const { path, agent } of requests) {
  const response = await fetch(`http://localhost:3000${path}`, {
    headers: { "User-Agent": agent },
  });
  const answer = `${response.status} ${response.statusText}`;
  console.log(`${path} as ${agent}: ${answer}`);
}
