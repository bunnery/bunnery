const base = "http://localhost:3000";
const json = { "Content-Type": "application/json" };

async function call(label: string, path: string, init?: RequestInit) {
  const answer = await fetch(base + path, init);
  console.log(label.padEnd(10), answer.status, await answer.text());
}

await call("found", "/orders/1");
await call("not found", "/orders/2");
await call("crash", "/orders/broken");
await call("refused", "/orders", {
  method: "POST",
  headers: json,
  body: JSON.stringify({ total: "ten" }),
});
await call("bad JSON", "/orders", {
  method: "POST",
  headers: json,
  body: '{"total":',
});
await call("no route", "/invoices");
