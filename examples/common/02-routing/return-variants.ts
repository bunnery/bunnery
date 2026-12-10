/**
 * The rest of a returned response: `reply()`'s options (`headers`, `type`,
 * `variant`), `reply.redirect()`, the statuses without a body, and the
 * OpenAPI `discriminator` of a tagged union.
 *
 * ```bash
 * bun 02-routing/return-variants.ts
 * ```
 *
 * - **`reply(status, body, { headers })`** sets each header; with a
 *   `returns()` table, each header the status declares must be given, and
 *   `RoutesOf` lists them as `responseHeaders`.
 * - **`reply(status, body, { type })`** sends the body as that media type: a
 *   string as `text/csv` rather than `text/plain`. With a table, the type must
 *   be one the status declares, and the body that media type's.
 * - **`reply(status, body, { variant })`** names the `variants()` variant the
 *   response is, as `res.variant()` does.
 * - **`reply.redirect(location, status = 302)`** answers as `res.redirect()`
 *   does: `Location` encoded, Express's short body, none for `HEAD`.
 * - **`204`, `205`, `304` and the `1xx` statuses** take no body: the types
 *   refuse one.
 * - **A tagged union** (`z.discriminatedUnion`) gets a `discriminator` in the
 *   generated document.
 * - Each `@ts-expect-error` below is a reply the compiler refuses;
 *   `bun scripts/typecheck.ts` fails if one starts to compile.
 */
import type { RouterErrorMiddlewareHandler, RoutesOf } from "@bunnery/common";
import {
  BunRouter,
  createTestLogger,
  defineRoutes,
  reply,
  returns,
  variants,
} from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Returned responses: headers, media types, variants, redirects");

const User = z.object({ id: z.string(), name: z.string() });
const Report = z.object({ id: z.string(), total: z.number() });
const UserView = z.object({ kind: z.literal("user"), id: z.string() });
const TeamView = z.object({ kind: z.literal("team"), name: z.string() });

const api = defineRoutes("/api", (r) => ({
  create: r.post(
    "/users",
    returns(
      {
        201: {
          headers: z.object({ location: z.string() }),
          content: { "application/json": User },
        },
        429: { headers: z.object({ "retry-after": z.string() }) },
      },
      (req) =>
        req.get("x-busy") === "1"
          ? reply(429, undefined, { headers: { "retry-after": "30" } })
          : reply(
              201,
              { id: "2", name: "Grace" },
              { headers: { location: "/api/users/2" } },
            ),
    ),
  ),
  report: r.get(
    "/report",
    returns(
      {
        200: {
          content: { "application/json": Report, "text/csv": z.string() },
        },
      },
      (req) =>
        req.accepts(["json", "csv"]) === "csv"
          ? reply(200, "id,total\nr1,3", { type: "text/csv" })
          : { id: "r1", total: 3 },
    ),
  ),
  me: r.get(
    "/me",
    returns(
      {
        200: variants({
          admin: {
            content: {
              "application/json": User.extend({ email: z.string() }),
            },
          },
          user: { content: { "application/json": User } },
        }),
      },
      (req) =>
        req.get("x-role") === "admin"
          ? reply(
              200,
              { id: "1", name: "Ada", email: "ada@example.com" },
              { variant: "admin" },
            )
          : reply(200, { id: "1", name: "Ada" }, { variant: "user" }),
    ),
  ),
  old: r.get(
    "/old",
    returns({ 301: { headers: z.object({ location: z.string() }) } }, () =>
      reply.redirect("/api/new", 301),
    ),
  ),
  cached: r.get(
    "/cached",
    returns({ 200: User, 304: null }, (req) =>
      req.get("if-none-match") === '"v1"'
        ? reply(304, null, { headers: { etag: '"v1"' } })
        : reply(200, { id: "1", name: "Ada" }, { headers: { etag: '"v1"' } }),
    ),
  ),
  who: r.get(
    "/who/:kind",
    returns(
      { 200: z.discriminatedUnion("kind", [UserView, TeamView]) },
      (req) =>
        req.params.kind === "team"
          ? { kind: "team" as const, name: "core" }
          : { kind: "user" as const, id: "7" },
    ),
  ),
}));

const { logger } = createTestLogger();
const app = new BunRouter({ logger, responseValidation: "error" });
app.use(api.mount, api.router);
app.use(((error, _req, res, _next) => {
  res.status(500).json({ refused: String(error) });
}) satisfies RouterErrorMiddlewareHandler);

/* ------------------------------------------------------------------ */
step("headers: given, checked, and listed in RoutesOf");

const created = await app.fetch("/api/users", { method: "POST" });
checkEqual(
  "the 201 carries its declared location",
  [created.status, created.headers.get("location")],
  [201, "/api/users/2"],
);
const busy = await app.fetch("/api/users", {
  method: "POST",
  headers: { "x-busy": "1" },
});
checkEqual(
  "the 429 its retry-after, with no body",
  [busy.status, busy.headers.get("retry-after"), await busy.text()],
  [429, "30", ""],
);
type CreatedHeaders = RoutesOf<
  typeof api
>["POST /api/users"]["responseHeaders"];
const headerNames: {
  [S in keyof CreatedHeaders]: (keyof CreatedHeaders[S])[];
} = { 201: ["location"], 429: ["retry-after"] };
show("RoutesOf's responseHeaders", headerNames);

/* ------------------------------------------------------------------ */
step("type: one status, two media types");

const csv = await app.fetch("/api/report", { headers: { accept: "text/csv" } });
checkEqual(
  "text/csv is sent as text/csv",
  [csv.headers.get("content-type"), await csv.text()],
  ["text/csv; charset=utf-8", "id,total\nr1,3"],
);
const json = await app.fetch("/api/report");
checkEqual("JSON otherwise", await json.json(), { id: "r1", total: 3 });

/* ------------------------------------------------------------------ */
step("variant: the variants() variant a reply is");

const admin = await app.fetch("/api/me", { headers: { "x-role": "admin" } });
checkEqual("the admin variant", await admin.json(), {
  id: "1",
  name: "Ada",
  email: "ada@example.com",
});
const plain = await app.fetch("/api/me");
checkEqual("the user variant", await plain.json(), { id: "1", name: "Ada" });

/* ------------------------------------------------------------------ */
step("reply.redirect() and the statuses without a body");

const moved = await app.fetch("/api/old");
checkEqual(
  "a 301 with its Location",
  [moved.status, moved.headers.get("location")],
  [301, "/api/new"],
);
const head = await app.fetch("/api/old", { method: "HEAD" });
checkEqual("HEAD gets it without a body", await head.text(), "");
const fresh = await app.fetch("/api/cached", {
  headers: { "if-none-match": '"v1"' },
});
checkEqual(
  "a 304 with its ETag and no body",
  [fresh.status, fresh.headers.get("etag"), await fresh.text()],
  [304, '"v1"', ""],
);

/* ------------------------------------------------------------------ */
step("The document: a discriminator for the tagged union");

const { document } = generateOpenApi(app, { title: "Api", version: "1" });
const who = (
  document.paths as Record<
    string,
    {
      get: {
        responses: Record<
          string,
          { content: Record<string, { schema: { discriminator?: unknown } }> }
        >;
      };
    }
  >
)["/api/who/{kind}"]!.get.responses["200"]!.content["application/json"]!.schema;
checkEqual("discriminator: { propertyName: kind }", who.discriminator, {
  propertyName: "kind",
});

/* ------------------------------------------------------------------ */
step("What the types refuse");

const withLocation = {
  201: {
    headers: z.object({ location: z.string() }),
    content: { "application/json": User },
  },
};
const noLocation = () => reply(201, { id: "1", name: "x" });
const csvTable = {
  200: { content: { "application/json": Report, "text/csv": z.string() } },
};
const reportAsCsv = () =>
  reply(200, { id: "r", total: 1 }, { type: "text/csv" });
/** Never called: each line is a compile error, which is the check. */
export const refusedAtCompileTime = () => {
  // @ts-expect-error -- the 201 declares a location, and none is given
  returns(withLocation, noLocation);
  // @ts-expect-error -- text/csv's body is a string, not a Report
  returns(csvTable, reportAsCsv);
  // @ts-expect-error -- HTTP defines 204 without a body
  reply(204, { ok: true });
  // @ts-expect-error -- 200 is not a redirect status
  reply.redirect("/new", 200);
};
let thrown: unknown;
try {
  reply.redirect("/new", 200 as 301);
} catch (error) {
  thrown = error;
}
checkEqual(
  "…and at run time reply.redirect() throws for one",
  String(thrown),
  "RangeError: reply.redirect(): the status must be 301, 302, 303, 307 or 308, got 200",
);
check(
  "the refused replies stay compile errors (bun scripts/typecheck.ts)",
  true,
);

summary();
