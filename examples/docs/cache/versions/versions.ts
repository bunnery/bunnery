import { createCache, memoryDriver } from "@bunnery/cache";

// One store, as Redis or a SQL table would be, shared by every deploy.
const driver = memoryDriver();

// Deploy 1 stores a user as one name.
interface UserV1 {
  name: string;
}
const before = createCache<{ [key: `user:${number}`]: UserV1 }>({
  driver,
  namespace: "app",
  version: "v1",
  ttl: 60 * 60_000,
});
await before.set("user:1", { name: "Ada Lovelace" });

// Deploy 2 splits the name. It bumps the version instead of flushing.
interface UserV2 {
  first: string;
  last: string;
}
const after = createCache<{ [key: `user:${number}`]: UserV2 }>({
  driver,
  namespace: "app",
  version: "v2",
  ttl: 60 * 60_000,
});
console.log(
  `v2 reads the old entry: ${(await after.get("user:1")) !== undefined}`,
);
const user = await after.getOrSet(
  "user:1",
  () => ({ first: "Ada", last: "Lovelace" }),
  { required: true },
);
console.log(`v2 loads it again: ${user.first} ${user.last}`);

// A server still on deploy 1, during the rollout, reads its own shape.
console.log(`v1 still reads: ${(await before.get("user:1"))?.name}`);

// Namespaces keep caches apart on one store.
const users = after.namespace("users");
const orders = after.namespace("orders");
await users.set("user:2", { first: "Grace", last: "Hopper" });
await orders.set("user:2", { first: "Order", last: "Desk" });
await users.clear();
console.log(
  `After users.clear(): users ${await users.has("user:2")}, orders ${await orders.has("user:2")}`,
);
console.log(`And v1's entry is untouched: ${await before.has("user:1")}`);
