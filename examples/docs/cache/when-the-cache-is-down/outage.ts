import { createCache, memoryDriver } from "@bunnery/cache";
// faulty() wraps a driver so you can make it fail on purpose.
import { faulty } from "@bunnery/cache/testing";

const driver = faulty(memoryDriver());
const cache = createCache<Record<string, string>>({
  driver,
  timeout: 200, // ms per cache operation
  circuit: { failures: 3, cooldown: 1_000 },
});

cache.on("error", ({ phase }) => console.log(`  cache error (${phase})`));
cache.on("circuit-open", () => console.log("  circuit open: cache skipped"));
cache.on("circuit-close", () => console.log("  circuit closed"));

let queries = 0;
async function loadUser() {
  queries++;
  return "Ada";
}

async function visit(label: string) {
  const started = performance.now();
  const user = await cache.getOrSet("user:1", loadUser);
  const ms = Math.round(performance.now() - started);
  const took = ms < 1_000 ? "under a second" : `${ms} ms`;
  console.log(`${label}: ${user}, ${took}, queries: ${queries}`);
}

await visit("Cache up");
await visit("Cache up");

driver.setFaults({ down: true }); // the cache server goes away
for (let i = 1; i <= 4; i++) await visit(`Down, visit ${i}`);

driver.setFaults({ hangMs: 5_000 }); // back, but answering slowly
await Bun.sleep(1_100); // past the cooldown
await visit("Slow");

driver.setFaults({}); // healthy again
await Bun.sleep(1_100);
await visit("Back");
await visit("Back");

await cache.close();
