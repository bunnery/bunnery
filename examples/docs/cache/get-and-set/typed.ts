import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

interface User {
  name: string;
  joined: Date;
}

const cache = createCache<{
  // Which keys hold which kind of value.
  [key: `user:${number}`]: User;
  [key: `visits:${string}`]: number;
}>({
  driver: memoryDriver(),
  ttl: 60_000,
});

const ada = { name: "Ada", joined: new Date() };
await cache.set("user:42", ada);
const user = await cache.get("user:42"); // User | undefined
console.log(`Hello, ${user?.name}`);

await cache.close();
