const base = "http://127.0.0.1:3000/products";
const v1 = { "X-API-Version": "1" };

async function show(query: string, headers: Record<string, string> = v1) {
  const answer = await fetch(base + query, { headers });
  console.log(query || "(none)", answer.status, await answer.text());
}

await show("");
await show("?page=2&sort=price&tag=bread&tag=fresh");
await show("?tag=bread");
await show("?page=zero");
await show("?sort=colour", {});
