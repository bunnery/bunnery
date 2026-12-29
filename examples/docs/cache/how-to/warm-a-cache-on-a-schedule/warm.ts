import { createCache, sqliteDriver } from "@bunnery/cache";
import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

interface PriceList {
  version: number;
  items: number;
}
interface Schema {
  prices: PriceList;
}

const cache = createCache<Schema>({
  driver: sqliteDriver({ path: "cache.sqlite" }),
});

// The slow part: in a real app, a query over many tables.
let version = 0;
async function buildPriceList(): Promise<PriceList> {
  await Bun.sleep(300);
  version += 1;
  return { version, items: 1_200 };
}

// A job refreshes the cache every second, before it expires.
const jobs = { namespace: "my-app", driver: new MemoryDriver() };
const refresh = new BunQueue("refresh", jobs);
await refresh.add("prices", {}, { repeat: { every: "1 second", limit: 3 } });

let warmed = Promise.withResolvers<void>();
const worker = new BunQueueWorker(
  "refresh",
  async () => {
    const list = await buildPriceList();
    await cache.set("prices", list, { ttl: 5_000 });
    console.log(`Warmed: version ${list.version}`);
    warmed.resolve();
  },
  jobs,
);
void worker.run();

// A request reads the cache. Only a miss would build the list.
async function handleRequest() {
  const list = await cache.getOrSet("prices", buildPriceList, {
    ttl: 5_000,
    required: true,
  });
  console.log(`A request reads version ${list.version}`);
}

for (let run = 0; run < 3; run++) {
  await warmed.promise;
  warmed = Promise.withResolvers<void>();
  await handleRequest();
  await handleRequest();
}
console.log(`Lists built: ${version}, all of them by the job`);

await worker.close();
await refresh.close();
await cache.delete("prices");
await cache.close();
