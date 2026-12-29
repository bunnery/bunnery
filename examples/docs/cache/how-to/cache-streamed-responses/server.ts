import type { BunRequest, BunResponse } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

const cache = createCache({ driver: memoryDriver() });
const app = new BunHttpAdapter();
// Keep a copy of a streamed answer up to 64 KiB.
const buffered = cacheResponse(cache, { streams: { buffer: 64 * 1024 } });

// 1. A report written row by row: each row reaches the visitor at once.
let reports = 0;
app.get("/report", buffered, async (_req: BunRequest, res: BunResponse) => {
  reports += 1;
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Cache-Control", "max-age=60");
  res.write(`report,${reports}\n`);
  for (let row = 1; row <= 3; row++) {
    await Bun.sleep(100); // a slow query, one row at a time
    res.write(`row,${row}\n`);
  }
  await res.end();
});

// 2. An export bigger than the buffer: sent whole, never stored.
let exports = 0;
app.get("/export", buffered, async (_req: BunRequest, res: BunResponse) => {
  exports += 1;
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Cache-Control", "max-age=60");
  for (let part = 0; part < 3; part++) {
    res.write(`export,${exports},${"x".repeat(40 * 1024)}\n`);
    await Bun.sleep(100);
  }
  await res.end();
});

// 3. Server-sent events: live, so never stored.
let feeds = 0;
app.get("/live", buffered, async (_req: BunRequest, res: BunResponse) => {
  feeds += 1;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "max-age=60");
  for (let tick = 1; tick <= 2; tick++) {
    res.write(`data: feed ${feeds}, tick ${tick}\n\n`);
    await Bun.sleep(100);
  }
  await res.end();
});

await app.listen(3000);
console.log("Listening on http://localhost:3000");
