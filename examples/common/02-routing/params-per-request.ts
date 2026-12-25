/**
 * Each request has its own `req.params`, as on Express: a middleware or
 * handler may change it in place, and the change stays with that request,
 * even though the router caches the match for the next request on the same
 * path. Within one route the callbacks share it.
 *
 * ```bash
 * bun 02-routing/params-per-request.ts
 * ```
 *
 * - `req.params.id = …` in a route's first callback reaches its later ones.
 * - A wildcard's `shift()` takes a segment off for that request only.
 * - The next request to the same path matches afresh: the change is gone.
 * - With `routeCacheMax: 0` nothing is cached; each request still starts
 *   from its own match.
 */
import type { BunRequest, BunResponse, NextFunction } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("req.params: each request its own");

/** An app whose routes change their params in place. */
function makeApp(options: { routeCacheMax?: number } = {}) {
  const app = new BunHttpAdapter(0, { logger: noopLogger, ...options });

  // The first callback normalises the id; the second reads it.
  app.get(
    "/orders/:id",
    (req: BunRequest, _res: BunResponse, next: NextFunction) => {
      req.params.id = String(req.params.id).toUpperCase();
      next();
    },
    (req: BunRequest, res: BunResponse) => {
      res.json({ id: req.params.id });
    },
  );

  // A wildcard: the first segment is the tenant, the rest the file.
  // The path literal types `req.params.path` as a `string[]`.
  app.get("/files/*path", (req, res) => {
    const segments = req.params.path;
    const tenant = segments.shift();
    res.json({ tenant, rest: segments });
  });

  // Reads the params as matched, for the "next request" check.
  app.get("/raw/:id", (req, res) => {
    const before = req.params.id;
    req.params.id = "changed";
    res.json({ before });
  });
  return app;
}

/** GETs `path` and answers its JSON. */
async function get(app: BunHttpAdapter, path: string): Promise<unknown> {
  return (await app.fetch(path)).json();
}

for (const [label, options] of [
  ["the route cache on (the default)", {}],
  ["routeCacheMax: 0", { routeCacheMax: 0 }],
] as const) {
  step(label);
  const app = makeApp(options);

  checkEqual(
    "a change in the first callback reaches the second",
    await get(app, "/orders/ab-7"),
    { id: "AB-7" },
  );

  checkEqual(
    "a wildcard's shift() takes the tenant off",
    await get(app, "/files/acme/reports/q4.pdf"),
    { tenant: "acme", rest: ["reports", "q4.pdf"] },
  );
  checkEqual(
    "the same path again: the segment is back",
    await get(app, "/files/acme/reports/q4.pdf"),
    { tenant: "acme", rest: ["reports", "q4.pdf"] },
  );

  await get(app, "/raw/42");
  checkEqual(
    "a param changed by one request is matched afresh for the next",
    await get(app, "/raw/42"),
    { before: "42" },
  );
}

summary();
