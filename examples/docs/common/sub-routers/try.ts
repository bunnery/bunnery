const base = "http://127.0.0.1:3000";
const admin = { Authorization: "Bearer replace-me" };

async function show(path: string, headers?: Record<string, string>) {
  const answer = await fetch(base + path, { headers });
  console.log(path, answer.status, await answer.text());
}

await show("/users/7");
await show("/users/7/orders/31");
await show("/admin/stats");
await show("/admin/stats", admin);
await show("/");
