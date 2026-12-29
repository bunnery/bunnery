import {
  createCache,
  memoryDriver,
  redundant,
  UnsupportedOperationError,
} from "@bunnery/cache";
import { faulty } from "@bunnery/cache/testing";

// Two stores. faulty() lets this program take the first down.
const primary = faulty(memoryDriver());
const secondary = memoryDriver();

// Users are strings; visits is a counter.
interface Schema {
  [key: `user:${number}`]: string;
  visits: number;
}

const cache = createCache<Schema>({
  driver: redundant([primary, secondary], {
    write: "all", // every write goes to both
    ack: "all", // and waits for both
    read: "failover", // read the first; on failure, the next
    timeout: 100, // ms per member, per operation
    circuit: { failures: 2, cooldown: 500 },
  }),
  ttl: 60_000,
});

cache.on("member-down", ({ index }) => {
  console.log(`event: member ${index} down`);
});
cache.on("member-dirty", ({ index, op }) => {
  console.log(`event: member ${index} missed a ${op}`);
});
const rejoined = Promise.withResolvers<void>();
cache.on("member-up", ({ index, cleared }) => {
  console.log(`event: member ${index} up, emptied: ${cleared}`);
  rejoined.resolve();
});

await cache.set("user:1", "Ada");
await cache.increment("visits");

// 1. The first store goes down. Reads fail over.
primary.setFaults({ down: true });
for (let read = 0; read < 2; read += 1) {
  console.log(`user:1 reads ${await cache.get("user:1")}`);
}

// 2. A write while it is down reaches the second store.
await cache.set("user:2", "Grace");
console.log(`user:2 reads ${await cache.get("user:2")}`);

// 3. Counters live on the first store only: no failover.
try {
  await cache.increment("visits");
} catch (error) {
  const refused = error instanceof UnsupportedOperationError;
  console.log(`increment refused: ${refused}`);
}

// 4. It comes back. After the cooldown, the next call
// probes it, and it rejoins empty.
primary.setFaults({ down: false });
await Bun.sleep(600);
await cache.get("user:1");
await rejoined.promise;

// Its copy is gone, so the value loads again.
const user = await cache.getOrSet("user:2", async () => "Grace");
console.log(`user:2 reloaded: ${user}`);
console.log(`stats: ${cache.stats().loads} load`);

await cache.close();
