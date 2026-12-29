import { azureBlobDriver, createCache } from "@bunnery/cache";

// The portal's connection string, or UseDevelopmentStorage=true for Azurite.
const connectionString = Bun.env.AZURE_STORAGE_CONNECTION_STRING;
if (!connectionString) throw new Error("Set AZURE_STORAGE_CONNECTION_STRING");

interface Schema {
  [key: `export:${string}`]: { rows: number[] };
  [key: `downloads:${string}`]: number;
}

const cache = createCache<Schema, "exports">({
  driver: azureBlobDriver({
    // The container must exist: the driver never creates one.
    connection: { connectionString, container: "cache" },
    // Each cache's blobs under a prefix of their own.
    prefix: "app-cache",
  }),
  ttl: 24 * 60 * 60_000,
});

// A large value: one blob per entry.
const rows = Array.from({ length: 2_000 }, (_, index) => index);
await cache.set("export:2026-12", { rows }, { tags: ["exports"] });
const stored = await cache.get("export:2026-12");
console.log(`Export read back: ${stored?.rows.length} rows`);

// Counters use Azure's conditional writes.
await Promise.all(
  Array.from({ length: 20 }, () => cache.increment("downloads:2026-12")),
);
console.log(`Downloads: ${await cache.get("downloads:2026-12")}`);

// A tag invalidation writes one stamp blob.
await cache.invalidateTags(["exports"]);
const after = await cache.get("export:2026-12");
console.log(
  `After clearing exports: ${after === undefined ? "nothing" : "still there"}`,
);
await cache.close();
