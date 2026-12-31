import type { Cache } from "@bunnery/cache";
import { CacheDecryptError, createCache, memoryDriver } from "@bunnery/cache";

interface Profile {
  plan: string;
}
interface Schema {
  [key: `user:${number}`]: Profile;
}

// The store every deploy shares, as Redis or a SQL table would be.
const driver = memoryDriver();
// The encryption key: 32 random bytes from your secret store.
const keys = [
  { id: "2026-12", key: crypto.getRandomValues(new Uint8Array(32)) },
];
const base = {
  driver,
  namespace: "app",
  ttl: 60 * 60_000,
};

function watch(name: string, cache: Cache<Schema>) {
  cache.on("error", (event) => {
    if (event.error instanceof CacheDecryptError) {
      console.log(`  ${name}: a miss (${event.error.reason})`);
    }
  });
  return cache;
}

// Before: the cache holds plain entries.
const plain = watch("old server", createCache<Schema>(base));
await plain.set("user:1", { plan: "pro" });
await plain.set("user:2", { plan: "free" });
await plain.set("user:3", { plan: "team" });

// Deploy 2: encrypt, and still read what was written before.
console.log("Deploy 2: encrypt with acceptUnencrypted");
const rollout = watch(
  "new server",
  createCache<Schema>({ ...base, encrypt: { keys, acceptUnencrypted: true } }),
);
console.log(
  `  new server reads a plain entry: ${(await rollout.get("user:1"))?.plan}`,
);
await rollout.set("user:4", { plan: "pro" });
// A server not deployed yet misses the sealed entry, and leaves it be.
await plain.get("user:4");
console.log(
  `  new server still reads it: ${(await rollout.get("user:4"))?.plan}`,
);
// touch() rewrites a plain entry sealed.
await rollout.touch("user:2", 60 * 60_000);
await plain.get("user:2");

// Deploy 3, after the longest TTL: plain entries are no longer read.
console.log("Deploy 3: without acceptUnencrypted");
const sealed = watch(
  "new server",
  createCache<Schema>({ ...base, encrypt: { keys } }),
);
const user3 = await sealed.getOrSet("user:3", () => ({ plan: "team" }), {
  required: true,
});
console.log(`  loaded again and sealed: ${user3.plan}`);
console.log(`  a sealed entry reads: ${(await sealed.get("user:4"))?.plan}`);
