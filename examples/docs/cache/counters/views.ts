import { createCache, sqliteDriver } from "@bunnery/cache";

// Counter keys hold numbers, and only numbers.
interface Schema {
  [key: `views:${string}`]: number;
  [key: `tries:${string}`]: number;
}

// One SQLite file, shared by every process on this machine.
const cache = createCache<Schema>({
  driver: sqliteDriver({ path: "counters.sqlite" }),
});

// 1. Count three views of the home page.
for (let view = 0; view < 3; view += 1) {
  await cache.increment("views:/home");
}
const views = await cache.get("views:/home");
console.log(`Home page views so far: ${views}`);

// 2. A window of one second, set when the counter is created.
await cache.delete("tries:ada");
const window = { ttl: 1_000 };
const first = await cache.increment("tries:ada", 1, window);
await Bun.sleep(600);
const second = await cache.increment("tries:ada", 1, window);
console.log(`Tries at 0 and 0.6 s: ${first}, ${second}`);

// The second try did not move the end: at 1.1 s it is gone.
await Bun.sleep(500);
const later = await cache.increment("tries:ada", 1, window);
console.log(`Tries at 1.1 s: ${later} (a new window)`);

// 3. Take one back, as when a sign-in try is refunded.
const refunded = await cache.decrement("tries:ada");
console.log(`After a refund: ${refunded}`);

await cache.close();
