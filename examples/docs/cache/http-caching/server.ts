import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";
import { cacheResponse } from "@kingsleyweb/bun-cache/http";

const cache = createCache({
  driver: memoryDriver(),
  namespace: "http", // apart from other values
});
const pages = cacheResponse(cache, { ttl: 60_000 });

const prices = { bread: 1200, milk: 900 };
const app = new BunHttpAdapter();

app.get("/prices", pages, async (req, res) => {
  console.log("Building the price list...");
  await Bun.sleep(500); // slow database queries
  res.json(prices);
});

app.post("/prices", pages, (req, res) => {
  prices.bread += 100;
  res.sendStatus(204);
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
