import { createCache } from "cache-manager";
import { Keyv } from "keyv";

const cache = createCache({
  stores: [new Keyv()], // in memory
  ttl: 60_000,
});

async function loadUser(id: number) {
  console.log(`Loading user ${id}`);
  await Bun.sleep(100);
  return { id, name: "Ada" };
}

const user = (id: number) =>
  cache.wrap(`user:${id}`, () => loadUser(id), 60_000);

console.log(JSON.stringify(await user(1)));
console.log(JSON.stringify(await user(1)));

await cache.set("greeting", "hello", 5_000);
console.log(await cache.get("greeting"));

await cache.del("user:1"); // after an edit
console.log(JSON.stringify(await user(1)));

await cache.disconnect();
