/**
 * Return values with several statuses: `reply(status, body)`, a returned
 * error's status, and `returns(table, handler)`, which declares a schema per
 * status, checks what the handler returns against it, and documents it.
 *
 * ```bash
 * bun 02-routing/return-tables.ts
 * ```
 *
 * - **One status needs nothing**: a `returns()` handler's return type is the
 *   route's `200`, which `RoutesOf` (and so a typed client) reads.
 * - **`reply(status, body)`** answers with another status. Its status and
 *   body are literal in its type, so `RoutesOf` lists each status a handler
 *   can answer with, with its body.
 * - **A returned error** goes to the error handlers, as a thrown one does.
 * - **`returns(table, handler)`** declares the statuses: the handler may
 *   return only what each declares (a compile error otherwise, naming the
 *   status), the router checks the body sent under `responseValidation`, and
 *   `generateOpenApi()` documents each status from the table.
 * - **The type-level half**: each `@ts-expect-error` below is a handler the
 *   compiler refuses. `bun scripts/typecheck.ts` fails if one starts to
 *   compile, so the lines are never run.
 */
import type { RouterErrorMiddlewareHandler, RoutesOf } from "@bunnery/common";
import {
  BunRouter,
  createTestLogger,
  defineRoutes,
  reply,
  Reply,
  returns,
} from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Return values with several statuses");

const Item = z.object({ id: z.string(), name: z.string() });
const Problem = z.object({ title: z.string() });
/** The items the routes answer from. */
const items = new Map([["1", { id: "1", name: "Lamp" }]]);

const { logger } = createTestLogger();

/* ------------------------------------------------------------------ */
step("reply(status, body): the statuses a handler answers with");

const inferred = defineRoutes("/inferred", (r) => ({
  get: r.get(
    "/:id",
    returns((req) => {
      const item = items.get(req.params.id);
      return item ?? reply(404, { title: "no such item" });
    }),
  ),
}));

const inferredApp = new BunRouter({ logger });
inferredApp.use(inferred.mount, inferred.router);

const found = await inferredApp.fetch("/inferred/1");
checkEqual(
  "a found item is the 200",
  [found.status, await found.json()],
  [200, { id: "1", name: "Lamp" }],
);
const missing = await inferredApp.fetch("/inferred/9");
checkEqual(
  "reply(404, …) answers with its status and body",
  [missing.status, await missing.json()],
  [404, { title: "no such item" }],
);

// The route map lists both statuses, each with its body.
type Inferred = RoutesOf<typeof inferred>["GET /inferred/:id"]["responses"];
const statuses: (keyof Inferred)[] = [200, 404];
show("RoutesOf's statuses", statuses);
const answer = reply(404, { title: "x" });
check("a reply is a Reply", answer instanceof Reply, answer);
checkEqual(
  "…with its status and body",
  [answer.status, answer.body],
  [404, { title: "x" }],
);

/* ------------------------------------------------------------------ */
step("returns(table, handler): a schema per status, checked and documented");

const tabled = defineRoutes("/items", (r) => ({
  get: r.get(
    "/:id",
    returns({ 200: Item, 404: Problem }, (req) => {
      const item = items.get(req.params.id);
      return item ?? reply(404, { title: "no such item" });
    }),
  ),
  // A cast past the types, so the check has something to refuse.
  broken: r.get(
    "/broken/:id",
    returns(
      { 200: Item, 404: Problem },
      () => ({ id: 1, name: "Lamp" }) as never,
    ),
  ),
}));

const app = new BunRouter({ logger, responseValidation: "error" });
app.use(tabled.mount, tabled.router);
// A refused body reaches the error handlers, as a thrown error does.
app.use(((error, _req, res, _next) => {
  res.status(500).json({ refused: String(error) });
}) satisfies RouterErrorMiddlewareHandler);

const ok = await app.fetch("/items/1");
checkEqual("a body the table declares is sent", ok.status, 200);
const notFound = await app.fetch("/items/9");
checkEqual("…as is a declared 404", notFound.status, 404);
const refused = await app.fetch("/items/broken/1");
show("a body the table refuses", refused.status);
checkEqual(
  "a body the 200 does not accept is refused (responseValidation: error)",
  refused.status,
  500,
);

const { document } = generateOpenApi(app, { title: "Items", version: "1" });
const operation = (
  document.paths as Record<
    string,
    { get: { responses: Record<string, unknown> } }
  >
)["/items/{id}"]!.get;
checkEqual(
  "generateOpenApi() documents each status of the table",
  Object.keys(operation.responses),
  ["200", "404"],
);

/* ------------------------------------------------------------------ */
step("What the table refuses at compile time");

const only200 = { 200: Item };
const both = { 200: Item, 404: Problem };
const conflict = () => reply(409, { title: "x" });
const wrongBody = () => reply(404, { id: "1", name: "x" });
// @ts-expect-error -- 409 is not a status the table declares
returns(only200, conflict);
// @ts-expect-error -- the 404's body is a Problem, not an Item
returns(both, wrongBody);
check(
  "the refused handlers stay compile errors (bun scripts/typecheck.ts)",
  true,
);

summary();
