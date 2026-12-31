import { createCache, memoryDriver } from "@bunnery/cache";

interface User {
  id: number;
  name: string;
}

// Each key pattern names the type of the value it holds.
interface Schema {
  [key: `user:${number}`]: User;
  [key: `hits:${string}`]: number;
}

// The second type names the tags this cache may use.
type Tag = "users" | "stats";

const cache = createCache<Schema, Tag>({
  driver: memoryDriver(),
  ttl: 60_000,
});

const ada = { id: 42, name: "Ada" };
await cache.set("user:42", ada, { tags: ["users"] });

// A read is typed by its key: User | undefined.
const user = await cache.get("user:42");
console.log(`user:42 is ${user?.name}`);

// getOrSet's loader must answer the key's type.
const grace = await cache.getOrSet("user:7", async () => ({
  id: 7,
  name: "Grace",
}));
console.log(`user:7 is ${grace?.name}`);

// increment takes only keys whose values are numbers.
const hits = await cache.increment("hits:/home");
console.log(`hits:/home is ${hits}`);

// Each of these is a type error, caught before it runs:
// cache.set("user:42", "Ada");      // a string is not a User
// cache.increment("user:42");       // a User is not a number
// cache.get("order:1");             // no such key in the schema
// cache.invalidateTags(["orders"]); // no such tag

await cache.close();
