const calls = [
  ["GET", "/cats"],
  ["POST", "/cats"],
  ["GET", "/cats/1"],
  ["GET", "/users/me"],
  ["GET", "/users/login"],
];

for (const [method, path] of calls) {
  const answer = await fetch(`http://localhost:3000${path}`, {
    method,
  });
  const audited = answer.headers.get("x-audited") ?? "-";
  console.log(method.padEnd(4), path.padEnd(12), audited);
}
