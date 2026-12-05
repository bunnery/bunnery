import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: memoryDriver(),
  ttl: 60_000,
});

let loads = 0;
async function buildReport() {
  loads++;
  await Bun.sleep(500); // half a second of slow work
  return "the sales report";
}

// 100 visitors ask for the report at the same moment.
const visitors = Array.from({ length: 100 }, () =>
  cache.getOrSet("report", buildReport),
);
const answers = await Promise.all(visitors);

console.log(`${answers.length} visitors got an answer.`);
console.log(`Reports built: ${loads}`);

await cache.close();
