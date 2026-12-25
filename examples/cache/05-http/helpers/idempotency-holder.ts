/**
 * The other process of `idempotency-wiring.ts`: the same app over the same
 * SQLite file, whose `POST /pay` never finishes, so it holds its key's
 * claim until it is killed. It prints its port once it listens. A helper,
 * not an example: `run-all.ts` skips this folder.
 *
 * ```bash
 * bun 05-http/helpers/idempotency-holder.ts <sqlite file>
 * ```
 */
import process from "node:process";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";

const path = process.argv[2];
if (path === undefined)
  throw new TypeError("usage: idempotency-holder.ts <sqlite file>");

const cache = createCache({ driver: sqliteDriver({ path }), sweepInterval: 0 });
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.post(
  "/pay",
  idempotency(cache, { scope: () => "ada", lockTtl: 600 }),
  async () => {
    // Holds the claim (renewed every third of lockTtl) until the process dies.
    await new Promise(() => {});
  },
);
const server = await app.listen(0, "127.0.0.1");
console.log(`port ${server.port}`);
