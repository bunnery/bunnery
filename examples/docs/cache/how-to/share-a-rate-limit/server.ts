import type { BunRequest, BunResponse } from "@bunnery/common";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { cacheThrottleStore } from "@bunnery/cache/throttle";
import { BunHttpAdapter, throttle } from "@bunnery/common";

// Every server opens the same store. Here, one SQLite file.
const cache = createCache({
  driver: sqliteDriver({ path: "limits.sqlite" }),
});

// Five requests a minute for each visitor, counted in the store...
const shared = throttle({
  limit: 5,
  window: "1m",
  store: cacheThrottleStore(cache),
});
// ...and the same limit counted by each server on its own.
const local = throttle({ limit: 5, window: "1m" });

const app = new BunHttpAdapter();
const port = Number(Bun.env.PORT ?? 3000);
const hello = (_req: BunRequest, res: BunResponse) => {
  res.send(`Hello from the server on ${port}`);
};
app.get("/shared", shared, hello);
app.get("/local", local, hello);

await app.listen(port);
console.log(`Listening on http://localhost:${port}/`);
