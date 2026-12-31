import { createCache, memoryDriver } from "@bunnery/cache";

interface User {
  id: number;
  name: string;
}

// The database: one user, and a count of the queries it answers.
const users = new Map<number, User>([[1, { id: 1, name: "Ada" }]]);
let queries = 0;
async function findUser(id: number) {
  queries += 1;
  await Bun.sleep(50);
  return users.get(id); // undefined when there is no such user
}

// 1. By default "not found" is not kept: every ask is a query.
const plain = createCache<Record<string, User>>({
  driver: memoryDriver(),
  ttl: 60_000,
});
for (let time = 0; time < 5; time += 1) {
  await plain.getOrSet("user:404", () => findUser(404));
}
console.log(`Without cacheUndefined: ${queries} queries`);
await plain.close();

// 2. With it, the miss is kept, for a time of its own.
const cache = createCache<Record<string, User>>({
  driver: memoryDriver(),
  ttl: 60_000, // a found user: one minute
  cacheUndefined: true, // remember "not found" too
  negativeTtl: 1_000, // but only for a second
});
const lookUp = (id: number) => cache.getOrSet(`user:${id}`, () => findUser(id));

queries = 0;
for (let time = 0; time < 5; time += 1) await lookUp(404);
console.log(`With cacheUndefined: ${queries} query`);

// 3. The miss expires after a second, so a new user is found.
users.set(404, { id: 404, name: "Grace" });
console.log(`At once: ${(await lookUp(404))?.name ?? "not found"}`);
await Bun.sleep(1_100);
console.log(`A second later: ${(await lookUp(404))?.name}`);

// 4. User 7 is not found, and the miss is kept. Then Alan signs up.
await lookUp(7);
users.set(7, { id: 7, name: "Alan" });
console.log(`User 7, plain: ${(await lookUp(7))?.name ?? "not found"}`);

// Where a value must exist, say so: a kept "not found" is then
// ignored, the loader runs, and the answer is typed User.
async function mustFind(id: number): Promise<User> {
  const found = await findUser(id);
  if (!found) throw new Error(`No user ${id}`);
  return found;
}
const alan = await cache.getOrSet("user:7", () => mustFind(7), {
  required: true,
});
console.log(`User 7, required: ${alan.name}`);

await cache.close();
