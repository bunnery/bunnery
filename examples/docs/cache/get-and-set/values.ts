import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 60_000, // one minute
});

await cache.set("user:42", {
  name: "Ada",
  joined: new Date("2024-03-01"),
});

const user = await cache.get("user:42");
console.log("get:", user);
console.log("has:", await cache.has("user:42"));

console.log("delete:", await cache.delete("user:42"));
console.log("get:", await cache.get("user:42"));

await cache.close();
