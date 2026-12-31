import { createCache, s3Driver } from "@bunnery/cache";

// s3://<access key>:<secret>@<host>/<bucket>?region=…
const url = Bun.env.CACHE_S3_URL;
if (!url) throw new Error("Set CACHE_S3_URL to your bucket");

interface Schema {
  [key: `export:${string}`]: string;
  [key: `downloads:${string}`]: number;
}

const cache = createCache<Schema>({
  driver: s3Driver({ url, prefix: "app-cache" }),
  ttl: 24 * 3_600_000, // a day
});

// A large value: one PUT to store it, one GET to read it.
const rows = Array.from({ length: 2_000 }, (_, n) => `row ${n}`);
await cache.set("export:2026-12", rows.join("\n"), {
  tags: ["exports"],
});
const exported = await cache.get("export:2026-12");
console.log(`Export read back: ${exported?.split("\n").length} rows`);

// Counters use conditional writes. Calls from one process on
// one key share a few writes.
await cache.delete("downloads:2026-12");
const counts = Array.from({ length: 20 }, () =>
  cache.increment("downloads:2026-12"),
);
await Promise.all(counts);
const downloads = await cache.get("downloads:2026-12");
console.log(`Downloads: ${downloads}`);

// Clearing a tag writes one object, however many entries carry it.
await cache.invalidateTags(["exports"]);
const after = await cache.get("export:2026-12");
console.log(`After clearing exports: ${after ?? "nothing"}`);

await cache.deleteMany(["export:2026-12", "downloads:2026-12"]);
await cache.close();
