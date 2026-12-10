/**
 * A `defineRoutes` registry whose routes declare their responses with
 * `returns(table, handler)` rather than a validator, for the round trip the
 * return-values plan asks of its tables: the OpenAPI document
 * `generateOpenApi` writes for them, generated into a route map
 * (`returns.gen.ts`, by `bun-client generate --module` from this file),
 * against the map @bunnery/common's `RoutesOf` infers from the same registry
 * (`returnsParity.type-test.ts`).
 *
 * It covers a table with several statuses and a bodiless one, the
 * single-schema shorthand, declared response headers, two media types under
 * one status, a text body, a stream, a download, `variants()`, a table
 * beside a validator's own `responses`, a coerced query beside a table, a
 * component named with `.meta({ id })`, and a table-less `returns()` (whose
 * statuses only its types know, so the document cannot list them):
 *
 * ```bash
 * bun lib/codegen/cli.ts generate --module __tests__/codegen/fixtures/returns.ts --out __tests__/codegen/fixtures/returns.gen.ts
 * ```
 */
import {
  BunRouter,
  chunks,
  defineRoutes,
  opaque,
  reply,
  returns,
  validate,
  variants,
} from "@bunnery/common";
import { z } from "zod";

export const Item = z
  .object({ id: z.string(), name: z.string(), tags: z.array(z.string()) })
  .meta({ id: "ReturnsItem" });

export const NotFound = z.object({ code: z.literal("NOT_FOUND") });
export const Conflict = z.object({
  code: z.literal("CONFLICT"),
  existing: z.string(),
});
export const Problem = z.object({ problem: z.string() });
export const AdminView = z.object({ id: z.string(), secret: z.string() });
export const PublicView = z.object({ id: z.string() });

/** One item, as every handler here answers it. */
const item = (id: string) => ({ id, name: "Ada", tags: ["x"] });

export const items = defineRoutes("/r", (r) => ({
  // Several statuses, one of them bodiless.
  getItem: r.get(
    "/items/:id",
    returns({ 200: Item, 404: NotFound, 410: null }, (req) =>
      req.params.id === "missing"
        ? reply(404, { code: "NOT_FOUND" })
        : req.params.id === "gone"
          ? reply(410)
          : item(req.params.id),
    ),
  ),
  // The shorthand: one schema is the 200.
  firstItem: r.get(
    "/first",
    returns(Item, () => item("1")),
  ),
  // Response headers, and a validator's request schemas beside the table.
  createItem: r.post(
    "/items",
    validate({ body: z.object({ name: z.string() }) }),
    returns(
      {
        201: {
          headers: z.object({ location: z.string() }),
          content: { "application/json": Item },
        },
        409: Conflict,
      },
      (req) =>
        req.body.name === "taken"
          ? reply(409, { code: "CONFLICT", existing: "1" })
          : reply(201, item("2"), { headers: { location: "/r/items/2" } }),
    ),
  ),
  // Two media types under one status.
  report: r.get(
    "/report",
    returns(
      {
        200: {
          content: { "application/json": Item, "text/csv": z.string() },
        },
      },
      () => item("3"),
    ),
  ),
  // A text body.
  greeting: r.get(
    "/greeting",
    returns({ 200: { content: { "text/plain": z.string() } } }, () => "hello"),
  ),
  // An NDJSON stream and a download.
  feed: r.get(
    "/feed",
    returns(
      {
        200: {
          content: {
            "application/x-ndjson": chunks(PublicView, { framing: "ndjson" }),
          },
        },
      },
      () => new ReadableStream<Uint8Array>(),
    ),
  ),
  invoice: r.get(
    "/invoice",
    returns({ 200: opaque("application/pdf"), 404: NotFound }, () =>
      reply(404, { code: "NOT_FOUND" }),
    ),
  ),
  // Variants: two whole responses under one status.
  view: r.get(
    "/view",
    returns(
      {
        200: variants({
          admin: { content: { "application/json": AdminView } },
          user: { content: { "application/json": PublicView } },
        }),
      },
      () => ({ id: "1" }),
    ),
  ),
  // A validator's own table beside the returns() table: one route, both
  // tables' statuses.
  joined: r.get(
    "/joined",
    validate(
      { query: z.object({ n: z.coerce.number() }) },
      { responses: { 400: Problem } },
    ),
    returns({ 200: Item }, (req) => item(String(req.query.n))),
  ),
  // No table: the statuses are in the types only.
  untabled: r.get(
    "/untabled/:id",
    returns((req) =>
      req.params.id === "missing"
        ? reply(404, { code: "NOT_FOUND" as const })
        : item(req.params.id),
    ),
  ),
}));

/** A fresh router with the registry mounted. */
export function buildRouter(): BunRouter {
  const router = new BunRouter();
  router.use(items.mount, items.router);
  return router;
}

export default buildRouter;
