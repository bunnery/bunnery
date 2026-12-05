import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 60_000,
});

async function loadUser(id: number) {
  console.log(`Loading user ${id} from the database...`);
  await Bun.sleep(200); // a slow query
  return { id, name: `User ${id}` };
}

// The same function, answered from the cache when it can.
const getUser = cache.wrap(loadUser, {
  key: (id) => `user:${id}`,
});

console.log(JSON.stringify(await getUser(1)));
console.log(JSON.stringify(await getUser(1)));
console.log(JSON.stringify(await getUser(2)));

await cache.close();
