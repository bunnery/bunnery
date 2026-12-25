/**
 * The app `deploying.ts` compiles with `bun build --compile`: an adapter
 * with a validated route. It listens on port 0 and prints one JSON line,
 * its port and what `routeModulePath` reads, then serves until it is
 * stopped.
 */
import process from "node:process";
import {
  BunHttpAdapter,
  noopLogger,
  routeModulePath,
  validate,
} from "@bunnery/common";
import { z } from "zod";

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.get(
  "/greet",
  validate({ query: z.object({ name: z.string().min(1) }) }),
  (req, res) => {
    res.json({ hello: req.query.name });
  },
);
const server = await app.listen(0, "127.0.0.1");
process.stdout.write(
  `${JSON.stringify({ port: server.port, routeModulePath })}\n`,
);
