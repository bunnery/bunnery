import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 60 * 60 * 1_000, // an hour
});

// Two posts by author 7, one by author 9.
await cache.set("post:1", "Hello from Ada", {
  tags: ["author:7", "posts"],
});
await cache.set("post:2", "Ada again", {
  tags: ["author:7", "posts"],
});
await cache.set("post:3", "Hi from Grace", {
  tags: ["author:9", "posts"],
});

// Author 7 changes their name: forget their posts.
await cache.invalidateTags(["author:7"]);

for (const key of ["post:1", "post:2", "post:3"]) {
  console.log(`${key}:`, await cache.get(key));
}

await cache.close();
