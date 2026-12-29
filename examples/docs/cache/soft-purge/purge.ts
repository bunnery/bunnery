import { createCache, memoryDriver } from "@bunnery/cache";

interface Schema {
  [key: `org:${number}:report`]: string;
}

const cache = createCache<Schema>({
  driver: memoryDriver(),
  softPurge: true, // allow invalidateTags(…, { mode: "stale" })
  ttl: 60_000,
  staleWhileRevalidate: 300_000, // serve stale for 5 minutes
});

// The report takes 200 ms to build, and counts its builds.
let builds = 0;
async function buildReport() {
  builds += 1;
  await Bun.sleep(200);
  return `report v${builds}`;
}
const tagged = { tags: ["org:7"] };

// How long one visitor waits, and what they get.
async function visit(who: string) {
  const started = performance.now();
  const report = await cache.getOrSet("org:7:report", buildReport, tagged);
  const waited = performance.now() - started;
  const speed = waited < 50 ? "at once" : "after a build";
  console.log(`${who}: ${report}, ${speed}`);
}

await visit("First visitor");

// A hard purge deletes: the next visitor waits for a build.
await cache.invalidateTags(["org:7"]);
await visit("After a delete");

// A soft purge marks stale: the next visitor gets the old
// report at once, and one build runs behind them.
await cache.invalidateTags(["org:7"], { mode: "stale" });
await visit("After a soft purge");
await Bun.sleep(300);
await visit("A moment later");

// get and has treat a purged entry as gone; getEntry shows it.
await cache.invalidateTags(["org:7"], { mode: "stale" });
const entry = await cache.getEntry("org:7:report");
console.log(`get: ${await cache.get("org:7:report")}`);
console.log(`getEntry: ${entry?.value}, stale: ${entry?.stale}`);

await cache.close();
