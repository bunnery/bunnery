// Sends `count` requests to `path` as one visitor, and
// prints the answers' statuses on one line.
async function send(path: string, count: number) {
  const headers = { "X-Forwarded-For": "203.0.113.5" };
  const statuses = [];
  for (let i = 0; i < count; i++) {
    const url = new URL(path, "http://localhost:3000");
    const response = await fetch(url, { headers });
    await response.body?.cancel();
    statuses.push(response.status);
  }
  console.log(`${path}: ${statuses.join(" ")}`);
}

await send("/search", 5);
await send("/export", 1);
await send("/", 10);
