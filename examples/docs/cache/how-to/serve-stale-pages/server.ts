import type {
  BunRequest,
  BunResponse,
  RouterErrorMiddlewareHandler,
} from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import { BunHttpAdapter } from "@bunnery/common";

const cache = createCache({ driver: memoryDriver() });
const app = new BunHttpAdapter();

// 1. A news page, fresh for a second, then refreshed in the background.
let edition = 0;
app.get(
  "/news",
  cacheResponse(cache, { revalidate: app }),
  async (_req: BunRequest, res: BunResponse) => {
    edition += 1;
    await Bun.sleep(500); // half a second to build
    res.setHeader("Cache-Control", "max-age=1, stale-while-revalidate=60");
    res.send(`News, edition ${edition}`);
  },
);

// 2. Prices, from a service that can fail or turn slow.
const STATES = ["up", "down", "slow"] as const;
let service: (typeof STATES)[number] = "up";
let quote = 0;
app.get(
  "/prices",
  cacheResponse(cache, { staleIfError: 60_000, hardTimeout: 300 }),
  async (_req: BunRequest, res: BunResponse) => {
    if (service === "down") throw new Error("the price service is down");
    if (service === "slow") await Bun.sleep(2_000);
    quote += 1;
    res.setHeader("Cache-Control", "max-age=1");
    res.send(`Prices, quote ${quote}`);
  },
);
app.use(((_err, _req, res, _next) => {
  res.status(503).send("Prices are unavailable");
}) satisfies RouterErrorMiddlewareHandler);

// A switch for trying it: POST /service?state=down
app.post("/service", (req: BunRequest, res: BunResponse) => {
  service = STATES.find((s) => s === req.query.state) ?? "up";
  res.send(`The price service is ${service}`);
});

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
