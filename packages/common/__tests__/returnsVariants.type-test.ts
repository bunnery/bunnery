/**
 * Compile-time assertions for the rest of a `returns()` answer: `reply()`'s
 * options (`type`, `headers`, `variant`), `reply.redirect()`, the statuses
 * HTTP defines without a body, `RoutesOf`'s `responseHeaders`, and the
 * refusal of a returned value for a status declared with `sse()`. Checked
 * by `bun run check` (`bun check`), never by `bun test`. Every
 * `@ts-expect-error` is a negative control: if the error stops appearing,
 * the check fails on the unused directive.
 */
import { z } from "zod";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import type { RoutesOf } from "../lib/defineRoutes";
import { defineRoutes } from "../lib/defineRoutes";
import type { Reply } from "../lib/reply";
import { reply } from "../lib/reply";
import { variants } from "../lib/responseBodies";
import { returns } from "../lib/returnValues";
import { sse } from "../lib/sse/declaration";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

declare const pick: () => boolean;

const Report = z.object({ total: z.number() });
const report = { total: 3 };
const User = z.object({ id: z.string() });
const user = { id: "1" };
const AdminView = z.object({ id: z.string(), secret: z.string() });
const UserView = z.object({ id: z.string() });
const adminView = { id: "1", secret: "s" };

// ---------------------------------------------------------------------------
// reply()'s options, recorded in its type
// ---------------------------------------------------------------------------

export const withAll = reply(200, "a,b", {
  type: "text/csv",
  headers: { "Cache-Control": "no-store" },
  variant: "export",
});
type _options = Expect<
  Equal<
    typeof withAll,
    Reply<200, "a,b", { "cache-control": "no-store" }, "text/csv", "export">
  >
>;
export const bare = () => reply(204);
type _none = Expect<Equal<ReturnType<typeof bare>, Reply<204>>>;
// @ts-expect-error a header value is a string or a list of strings
reply(200, "x", { headers: { "retry-after": 30 } });
// @ts-expect-error an unknown option
reply(200, "x", { status: 201 });

// ---------------------------------------------------------------------------
// Several media types under one status
// ---------------------------------------------------------------------------

const media = {
  200: { content: { "application/json": Report, "text/csv": z.string() } },
};
returns(media, () => reply(200, "a,b\n1,2", { type: "text/csv" }));
returns(media, () =>
  pick() ? report : reply(200, "a,b", { type: "text/csv" }),
);
// @ts-expect-error text/csv's body is a string, not a Report
returns(media, () => reply(200, report, { type: "text/csv" }));
returns(
  { 200: { content: { "application/json": Report } } },
  // @ts-expect-error text/html is not declared for 200
  () => reply(200, "<p>", { type: "text/html" }),
);
// @ts-expect-error with JSON declared, a plain string would be sent as text/plain
returns(media, () => "a,b");
// @ts-expect-error likewise for a reply() that names no media type
returns(media, () => reply(200, "a,b"));

// ---------------------------------------------------------------------------
// Typed response headers per status
// ---------------------------------------------------------------------------

const createdTable = {
  201: {
    headers: z.object({ location: z.string() }),
    content: { "application/json": User },
  },
  429: { headers: z.object({ "retry-after": z.string() }) },
};
export const created = defineRoutes("/users", (r) => ({
  create: r.post(
    "/",
    returns(createdTable, () =>
      pick()
        ? reply(429, undefined, { headers: { "retry-after": "30" } })
        : reply(201, user, { headers: { Location: "/users/1" } }),
    ),
  ),
}));
type H = RoutesOf<typeof created>["POST /users/"]["responseHeaders"];
type _h1 = Expect<
  Equal<H, { 201: { location: string }; 429: { "retry-after": string } }>
>;
returns(
  { 201: { headers: z.object({ location: z.string() }) } },
  // @ts-expect-error 201 requires location
  () => reply(201, undefined, {}),
);
returns(
  { 201: { headers: z.object({ location: z.string() }) } },
  // @ts-expect-error 201 requires location, and no options give none
  () => reply(201),
);
returns(
  { 201: { headers: z.object({ location: z.string() }) } },
  // @ts-expect-error retry-after is not declared for 201
  () =>
    reply(201, undefined, {
      headers: { location: "/u/1", "retry-after": "1" },
    }),
);
// A status that declares no headers takes any.
returns({ 200: User }, () =>
  reply(200, user, { headers: { "cache-control": "no-store" } }),
);

// Without a table, the replies' headers are the view, each a string as it
// arrives; a name only some answers give is optional.
export const inferred = defineRoutes("/i", (r) => ({
  get: r.get(
    "/",
    returns(() =>
      pick()
        ? reply(200, user, { headers: { etag: '"1"', "x-trace": "a" } })
        : pick()
          ? reply(200, user, { headers: { etag: '"2"' } })
          : reply(404, { code: "NOT_FOUND" as const }),
    ),
  ),
  plain: r.get(
    "/plain",
    returns(() => user),
  ),
}));
type IH = RoutesOf<typeof inferred>["GET /i/"]["responseHeaders"];
type _ih = Expect<Equal<IH, { 200: { etag: string; "x-trace"?: string } }>>;
type _noHeaders = Expect<
  Equal<
    "responseHeaders" extends keyof RoutesOf<typeof inferred>["GET /i/plain"]
      ? 1
      : 0,
    0
  >
>;

// A validator's table gives the view too, and holds a returns() handler's
// headers.
export const validated = defineRoutes("/v", (r) => ({
  create: r.post(
    "/",
    validate({}, { responses: createdTable }),
    returns(() => reply(201, user, { headers: { location: "/v/1" } })),
  ),
}));
type _vh = Expect<
  Equal<
    RoutesOf<typeof validated>["POST /v/"]["responseHeaders"],
    { 201: { location: string }; 429: { "retry-after": string } }
  >
>;
new BunRouter().post(
  "/v",
  validate({}, { responses: createdTable }),
  // @ts-expect-error etag is not declared for 201
  returns(() => reply(201, user, { headers: { location: "/v/1", etag: "x" } })),
);

// ---------------------------------------------------------------------------
// Variants under one status
// ---------------------------------------------------------------------------

const views = {
  200: variants({
    admin: { content: { "application/json": AdminView } },
    user: { content: { "application/json": UserView } },
  }),
};
returns(views, () => reply(200, adminView, { variant: "admin" }));
returns(views, () => reply(200, user, { variant: "user" }));
// @ts-expect-error "guest" is not a variant
returns(views, () => reply(200, user, { variant: "guest" }));
returns(views, () =>
  // @ts-expect-error a UserView is not an AdminView
  reply(200, { id: 1 }, { variant: "admin" }),
);

// ---------------------------------------------------------------------------
// Bodiless answers
// ---------------------------------------------------------------------------

// @ts-expect-error a 204 has no body
returns({ 204: null }, () => reply(204, { ok: true }));
returns({ 204: null }, () => reply(204));
// @ts-expect-error HTTP defines 304 without a body
returns(() => reply(304, "x"));
// @ts-expect-error nor 205
reply(205, "x");
// @ts-expect-error nor a 1xx
reply(103, { hint: true });
reply(204, null);
reply(304);

// ---------------------------------------------------------------------------
// Redirects
// ---------------------------------------------------------------------------

export const toNew = reply.redirect("/new");
type _redirect = Expect<
  Equal<typeof toNew, Reply<302, undefined, { location: "/new" }>>
>;
export const moved = defineRoutes("/m", (r) => ({
  old: r.get(
    "/old",
    returns(() => reply.redirect("/new", 301)),
  ),
}));
type R = RoutesOf<typeof moved>["GET /m/old"];
type _r1 = Expect<Equal<R["responseHeaders"], { 301: { location: string } }>>;
type _r2 = Expect<Equal<R["responses"], { 301: undefined }>>;
// @ts-expect-error 200 is not a redirect status
reply.redirect("/new", 200);
// A table's location schema checks the location.
returns(
  {
    303: {
      headers: z.object({ location: z.templateLiteral(["/u/", z.string()]) }),
    },
  },
  () => reply.redirect("/u/1", 303),
);
returns(
  {
    303: {
      headers: z.object({ location: z.templateLiteral(["/u/", z.string()]) }),
    },
  },
  // @ts-expect-error the location must start with /u/
  () => reply.redirect("/elsewhere", 303),
);
returns(
  { 302: { headers: z.object({ location: z.string() }) } },
  // @ts-expect-error 301 is not declared
  () => reply.redirect("/x", 301),
);

// ---------------------------------------------------------------------------
// sse(): answered with res.sse(), never with a returned value
// ---------------------------------------------------------------------------

const events = {
  200: { content: { "text/event-stream": sse({ tick: z.number() }) } },
};
// @ts-expect-error a status declared with sse() takes no reply()
returns(events, () => reply(200, "data: 1\n\n"));
// @ts-expect-error nor a plain value
returns(events, () => "data: 1\n\n");
// What sends nothing is fine: the handler answers with res.sse().
returns(events, () => undefined);

// A declared header's value as it arrives: its string type, else `string`.
export const coerced = defineRoutes("/c", (r) => ({
  get: r.get(
    "/",
    returns(
      {
        200: {
          headers: z.object({
            "x-count": z.coerce.number(),
            "x-mode": z.enum(["a", "b"]),
            "x-note": z.string().optional(),
          }),
        },
      },
      () =>
        reply(200, undefined, { headers: { "x-count": "1", "x-mode": "a" } }),
    ),
  ),
}));
type _arrived = Expect<
  Equal<
    RoutesOf<typeof coerced>["GET /c/"]["responseHeaders"],
    { 200: { "x-count": string; "x-mode": "a" | "b"; "x-note"?: string } }
  >
>;

// ---------------------------------------------------------------------------
// responseMedia: each status's bodies by media type, when some status
// declares two or more.
// ---------------------------------------------------------------------------

const AdminBody = z.object({ id: z.string(), secret: z.string() });
export const mediaRegistry = defineRoutes("/m", (r) => ({
  report: r.get(
    "/report",
    returns(
      {
        200: {
          content: {
            "application/json": z.object({ when: z.date() }),
            "text/csv": z.string(),
          },
        },
        404: z.object({ title: z.string() }),
        204: null,
      },
      () => reply(200, "a", { type: "text/csv" }),
    ),
  ),
  view: r.get(
    "/view",
    returns(
      {
        200: variants({
          admin: {
            content: { "application/json": AdminBody, "text/csv": z.string() },
          },
          user: {
            content: { "application/json": z.object({ id: z.string() }) },
          },
        }),
      },
      () => reply(200, { id: "1" }, { variant: "user" }),
    ),
  ),
  single: r.get(
    "/single",
    returns({ 200: z.object({ id: z.string() }) }, () => ({ id: "1" })),
  ),
}));
type MediaRoutes = RoutesOf<typeof mediaRegistry>;
// A JSON body as it arrives (a Date as a string), a bodiless status left out.
type _media = Expect<
  Equal<
    MediaRoutes["GET /m/report"]["responseMedia"],
    {
      200: { "application/json": { when: string }; "text/csv": string };
      404: { "application/json": { title: string } };
    }
  >
>;
// A variants() status: each media type its variants declare, the union of
// their bodies under it.
type _variantMedia = Expect<
  Equal<
    MediaRoutes["GET /m/view"]["responseMedia"],
    {
      200: {
        "application/json": { id: string; secret: string } | { id: string };
        "text/csv": string;
      };
    }
  >
>;
// One media type per status: no responseMedia, as the generator writes none.
type _singleMedia = Expect<
  Equal<"responseMedia" extends keyof MediaRoutes["GET /m/single"] ? 1 : 0, 0>
>;
type MediaCrossed = Equal<
  MediaRoutes["GET /m/report"]["responseMedia"][200]["application/json"],
  string
>;
// @ts-expect-error -- the JSON body is not the text one
type _mediaCrossed = Expect<MediaCrossed>;
