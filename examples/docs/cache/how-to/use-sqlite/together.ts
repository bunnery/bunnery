import { cache } from "./cache";

await cache.delete("views:home");

// Two processes counting into the same file at the same time.
const runs = [1, 2].map(
  () => Bun.spawn(["bun", "count.ts"], { stdout: "inherit" }).exited,
);
await Promise.all(runs);

const views = await cache.increment("views:home", 0);
console.log(`Page views from both: ${views}`);
await cache.close();
