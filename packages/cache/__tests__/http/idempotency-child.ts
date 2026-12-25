/**
 * The second process of `idempotencyDrivers.test.ts`: the same route on the
 * same backend, one request with the key, then one line of JSON on stdout
 * (its status and whether its handler ran).
 *
 * Run as `bun idempotency-child.ts <redis|postgres> <url> <prefix> <key>`.
 */
import process from "node:process";
import { BunRouter } from "@bunnery/common";
import type { CacheDriver } from "../../lib/index";
import { createCache, postgresDriver, redisDriver } from "../../lib/index";
import { idempotency } from "../../lib/http/index";

const [kind, url, prefix, key] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
];
const driver: CacheDriver =
  kind === "redis"
    ? redisDriver({ url, prefix })
    : postgresDriver({ url, prefix });
const cache = createCache({ driver, sweepInterval: 0 });
const router = new BunRouter();
let ran = false;
router.post(
  "/pay",
  idempotency(cache, { scope: "global", fingerprint: false }),
  async (_req, res) => {
    ran = true;
    await Bun.sleep(400);
    res.status(201).send("done");
  },
);
const response = await router.fetch("/pay", {
  method: "POST",
  headers: { "idempotency-key": key },
  body: "{}",
});
await Bun.sleep(100);
const replayed = response.headers.get("idempotent-replayed") === "true";
process.stdout.write(
  `${JSON.stringify({ status: response.status, ran, replayed })}\n`,
);
await cache.close();
process.exit(0);
