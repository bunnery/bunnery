import { createCache, memoryDriver } from "@bunnery/cache";

// A price service that is quick today, and slow later on.
let delay = 10;
let price = "2.50";
async function fetchPrice(item: string, signal?: AbortSignal) {
  await Bun.sleep(delay);
  if (signal?.aborted) console.log(`  The ${item} lookup was cancelled`);
  return `${item} ${price}`;
}

const cache = createCache<Record<string, string>>({
  driver: memoryDriver(),
  ttl: 1_000, // fresh for a second
  staleIfError: 60_000, // and kept a minute longer, to stand in
});

// Whether a call answered at once, or kept its caller waiting.
async function timed(work: Promise<string | undefined>) {
  const start = performance.now();
  const value = await work;
  const seconds = (performance.now() - start) / 1_000;
  const wait = seconds < 0.5 ? "at once" : `after ${seconds} s`;
  return `${value}, ${wait}`;
}

// 1. A quick first load.
await cache.getOrSet("tea", () => fetchPrice("tea"));

// 2. The value goes stale, and the service turns slow (2 s).
await Bun.sleep(1_100);
delay = 2_000;
price = "2.75";
const soft = cache.getOrSet("tea", () => fetchPrice("tea"), {
  softTimeout: 100,
});
console.log(`softTimeout: ${await timed(soft)}`);

// 3. Nothing stale to stand in: stop waiting after 300 ms.
try {
  await cache.getOrSet("coffee", () => fetchPrice("coffee"), {
    hardTimeout: 300,
  });
} catch (error) {
  const name = error instanceof Error ? error.name : String(error);
  console.log(`hardTimeout: ${name}`);
}

// 4. The slow load of step 2 finishes in the background.
await Bun.sleep(2_000);
console.log(`Two seconds on: ${await cache.get("tea")}`);

// 5. Two callers share one load. One gives up: the load goes on.
delay = 300;
const load = ({ signal }: { signal: AbortSignal }) =>
  fetchPrice("juice", signal);
const impatient = new AbortController();
const one = cache.getOrSet("juice", load, {
  signal: impatient.signal,
});
const two = cache.getOrSet("juice", load);
await Bun.sleep(50);
impatient.abort();
const [a, b] = await Promise.allSettled([one, two]);
console.log(`One gives up: ${a.status}; the other: ${b.status}`);

// 6. Both give up: the loader's own signal aborts.
const both = [new AbortController(), new AbortController()];
const calls = both.map((controller) =>
  cache.getOrSet("milk", ({ signal }) => fetchPrice("milk", signal), {
    signal: controller.signal,
  }),
);
await Bun.sleep(50);
for (const controller of both) controller.abort();
await Promise.allSettled(calls);
await Bun.sleep(300);

await cache.close();
