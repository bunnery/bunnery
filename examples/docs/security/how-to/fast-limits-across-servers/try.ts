const headers = { "X-Forwarded-For": "203.0.113.5" };

// Searches from one visitor to one server: their statuses.
async function send(port: number, count: number) {
  const statuses: number[] = [];
  for (let i = 0; i < count; i++) {
    const url = `http://localhost:${port}/search`;
    const response = await fetch(url, { headers });
    await response.body?.cancel();
    statuses.push(response.status);
  }
  return statuses.join(" ");
}

// Long enough for two syncs of 250 ms.
const sync = () => Bun.sleep(600);

console.log(`Server A, 11: ${await send(3000, 11)}`);
await sync();
console.log(`Server B, first: ${await send(4000, 1)}`);
await sync();
console.log(`Server B, next: ${await send(4000, 1)}`);
