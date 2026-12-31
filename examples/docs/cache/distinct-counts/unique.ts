import { createCache, memoryDriver } from "@bunnery/cache";

const cache = createCache({ driver: memoryDriver() });
const day = { ttl: 86_400_000 }; // the sketch lives one day

// 1. Monday: Ada comes three times, Grace once.
for (const visitor of ["ada", "grace", "ada", "ada"]) {
  await cache.pfAdd("visitors:monday", visitor, day);
}
const monday = await cache.pfCount("visitors:monday");
console.log(`Monday: ${monday} different visitors`);

// pfAdd answers whether the sketch changed.
const again = await cache.pfAdd("visitors:monday", "ada", day);
console.log(`Ada again changed it: ${again}`);

// 2. Tuesday: a list in one call; Grace comes back.
await cache.pfAdd("visitors:tuesday", ["grace", "alan"], day);

// 3. Both days together: Grace is counted once.
const keys = ["visitors:monday", "visitors:tuesday"];
const week = await cache.pfCount(keys);
console.log(`Monday and Tuesday: ${week} different visitors`);

// 4. Fifty thousand visitors, in at most 12 KB.
const many = Array.from({ length: 50_000 }, (_, n) => `visitor-${n}`);
await cache.pfAdd("visitors:launch", many, day);
const estimate = await cache.pfCount("visitors:launch");
const thousands = Math.round(estimate / 1_000);
console.log(`Launch day: about ${thousands} thousand`);

await cache.close();
