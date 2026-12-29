const site = "http://localhost:3000";
const key = { "x-api-key": "demo-key-not-a-real-one" };

async function show(path: string, headers: Record<string, string> = {}) {
  const answer = await fetch(`${site}${path}`, { headers });
  console.log(`GET ${path} → ${answer.status} ${await answer.text()}`);
}

await show("/api/orders/7", key);
await show("/api/orders/7");
await show("/raw/orders/7");
await show("/raw/orders?page=2");
await show("/raw/orders?page=zero");
await show("/health/live");
