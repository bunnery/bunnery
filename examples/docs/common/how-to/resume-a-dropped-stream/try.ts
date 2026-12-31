import { readSse } from "@bunnery/common/sse";

const url = "http://localhost:3000/oven";
const post = { method: "POST" };
function bake(item: string) {
  return fetch(`${url}?item=${item}`, post);
}

// Reads `count` events, then drops the connection.
async function listen(count: number, lastId?: string) {
  const headers = new Headers();
  if (lastId) headers.set("last-event-id", lastId);
  const answer = await fetch(url, { headers });
  let seen = lastId;
  for await (const item of readSse(answer.body!)) {
    if (item.kind !== "event") continue;
    const parts = [item.id, item.event, item.data];
    console.log(" ", parts.filter(Boolean).join(" "));
    seen = item.id;
    if (--count === 0) break;
  }
  return seen;
}

console.log("first connection");
const waiting = listen(2);
await Bun.sleep(100);
await bake("rye");
await bake("buns");
const last = await waiting;

// Baked while nobody was listening.
await bake("bagels");
await bake("scones");

console.log(`back, after ${last}`);
const again = listen(3, last);
await Bun.sleep(100);
await bake("loaf");
await again;

console.log("back, after an id the server forgot");
await listen(1, "999");
