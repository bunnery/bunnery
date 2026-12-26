const base = "http://127.0.0.1:3000";

async function show(path: string, init?: RequestInit) {
  const answer = await fetch(base + path, init);
  console.log(path, answer.status, await answer.text());
}

await show("/");
await show("/partner/status");
await show("/partner/orders", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ item: "bread" }),
});
await show("/partner/nowhere");
