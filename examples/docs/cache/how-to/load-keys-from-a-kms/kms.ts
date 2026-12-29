import { createCache, memoryDriver } from "@bunnery/cache";

// A stand-in for your KMS or secret store: it holds the ring,
// and counts the calls it answers.
const newKey = () => crypto.getRandomValues(new Uint8Array(32));
const store = {
  ring: [{ id: "2026-11", key: newKey() }],
  reachable: true,
  calls: 0,
};

// The key function: the cache calls it, and never a KMS itself.
async function loadKeys() {
  store.calls += 1;
  await Bun.sleep(20); // a network call
  if (!store.reachable) throw new Error("KMS unreachable");
  return store.ring;
}

const cache = createCache({
  driver: memoryDriver(),
  timeout: 2_000, // the longest any operation waits for keys
  encrypt: { keys: loadKeys, keyRefresh: 500 },
});

cache.on("hit", ({ key, keyId }) => {
  console.log(`${key} opened with key ${keyId}`);
});
cache.on("error", ({ phase, error }) => {
  const reason = error instanceof Error ? error.message : "";
  console.log(`${phase} error: ${reason}`);
});

// 1. The first operation waits for the keys.
await cache.set("report:1", "October's report");
await cache.get("report:1");
console.log(`Key calls so far: ${store.calls}`);

// 2. Rotate: the new key seals, the old one still opens.
store.ring = [{ id: "2026-12", key: newKey() }, ...store.ring];
await Bun.sleep(600); // past keyRefresh
await cache.get("report:1"); // starts the refresh behind it
await Bun.sleep(100);
await cache.set("report:2", "November's report");
await cache.get("report:2");
console.log(`Key calls so far: ${store.calls}`);

// 3. The KMS goes down: the ring the cache has stays.
store.reachable = false;
await Bun.sleep(600);
await cache.set("report:3", "December's report");
await Bun.sleep(100);
await cache.get("report:3");

await cache.close();
