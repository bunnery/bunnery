import { createCache, memoryDriver } from "@bunnery/cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 60_000,
});

async function loadUser(id: number) {
  console.log(`Loading user ${id}`);
  await Bun.sleep(100);
  return { id, name: "Ada" };
}

const user = (id: number) =>
  cache.getOrSet(`user:${id}`, () => loadUser(id), { ttl: 60_000 });

console.log(JSON.stringify(await user(1)));
console.log(JSON.stringify(await user(1)));

await cache.set("greeting", "hello", { ttl: 5_000 });
console.log(await cache.get("greeting"));

await cache.delete("user:1"); // after an edit
console.log(JSON.stringify(await user(1)));

await cache.close();
