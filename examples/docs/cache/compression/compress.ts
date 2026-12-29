import { randomBytes } from "node:crypto";
import { createCache, memoryDriver } from "@bunnery/cache";

// A report of 1,000 rows, with many repeats.
const rows = Array.from({ length: 1_000 }, (_, id) => ({
  id,
  customer: `customer-${id % 40}`,
  status: id % 3 === 0 ? "active" : "idle",
}));
interface Report {
  title: string;
  rows: typeof rows;
}
const report: Report = { title: "Orders", rows };
const short: Report = { title: "Orders", rows: rows.slice(0, 5) };

// A photo stand-in: 64 KiB that no algorithm can shrink.
const photo = new Uint8Array(randomBytes(64 * 1024));

interface Schema {
  [key: `report${string}`]: Report;
  photo: Uint8Array;
}

// The default: zstd at level 3, for values over 16 KiB.
const cache = createCache<Schema>({ driver: memoryDriver() });
const asIs = { compress: false } as const; // store as it is

// The bytes one write stored, read from the cache's stats.
async function stored(write: () => Promise<boolean>) {
  cache.stats({ reset: true });
  await write();
  return cache.stats().bytesWritten;
}
const kib = (bytes: number) => `${Math.round(bytes / 1024)} KiB`;

const packed = await stored(() => cache.set("report", report));
const plain = await stored(() => cache.set("report", report, asIs));
console.log(`report: ${kib(plain)}, stored in ${kib(packed)}`);

// Bytes that do not shrink are kept as they are.
const kept = await stored(() => cache.set("photo", photo));
console.log(`photo: stored in ${kib(kept)}, as it is`);

// A value under the threshold is never compressed.
const small = await stored(() => cache.set("report:short", short));
const same = await stored(() => cache.set("report:short", short, asIs));
console.log(`short report: left alone: ${small === same}`);

// Another algorithm, level and threshold, for one cache.
const brotli = createCache<Schema>({
  driver: memoryDriver(),
  compress: { algorithm: "br", level: 5, threshold: 1_024 },
});
await brotli.set("report", report);
const back = await brotli.get("report");
console.log(`Brotli reads back ${back?.rows.length} rows`);

await cache.close();
await brotli.close();
