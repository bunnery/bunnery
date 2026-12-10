/**
 * Response variants through the client: a result's typed `headers`, the
 * `accept` call option over a route's `responseMedia`, and a tagged union's
 * body, over a `defineRoutes()` registry read with @bunnery/common's
 * `RoutesOf` and served in process (`router.fetch`). The generated zod and
 * arktype modules check a tagged union by its tag (the fixture app's
 * `POST /api/shapes`).
 *
 * Every `@ts-expect-error` is a negative control: `bun test --check` fails
 * on an unused one.
 */
import type { RoutesOf } from "@bunnery/common";
import type { StandardSchemaV1 } from "@bunnery/contract";
import { describe, expect, it } from "bun:test";
import { BunRouter, defineRoutes, reply, returns } from "@bunnery/common";
import { z } from "zod";
import * as zodMini from "zod/mini";
import { createClient } from "../lib/index";
import { schemas as arktypeSchemas } from "./codegen/fixtures/app.arktype.gen";
import { schemas as classicSchemas } from "./codegen/fixtures/app.zod-classic.gen";
import { schemas as miniSchemas } from "./codegen/fixtures/app.zod-mini.gen";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

const Report = z.object({ id: z.string(), total: z.number() });
const report = { id: "r1", total: 3 };
const User = z.object({ id: z.string() });
const UserView = z.object({ kind: z.literal("user"), id: z.string() });
const TeamView = z.object({ kind: z.literal("team"), name: z.string() });

const routes = defineRoutes("/v", (r) => ({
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
          : report,
    ),
  ),
  create: r.post(
    "/users",
    returns(
      {
        201: {
          headers: z.object({
            location: z.string(),
            "x-trace": z.string().optional(),
          }),
          content: { "application/json": User },
        },
        429: { headers: z.object({ "retry-after": z.string() }) },
      },
      (req) =>
        req.get("x-busy") === "1"
          ? reply(429, undefined, { headers: { "retry-after": "30" } })
          : reply(
              201,
              { id: "1" },
              { headers: { location: "/v/users/1", "x-trace": "t1" } },
            ),
    ),
  ),
  // No table: any headers, each typed as it arrives.
  trace: r.get(
    "/trace",
    returns(() => reply(200, "ok", { headers: { "x-trace": ["a", "b"] } })),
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

const app = new BunRouter();
app.use(routes.mount, routes.router);
/** What the last request asked for in its `Accept` header. */
let lastAccept: string | null = null;
const api = createClient<RoutesOf<typeof routes>>({
  baseUrl: "http://app.test",
  fetch: (request) => {
    lastAccept = request.headers.get("accept");
    return app.fetch(request);
  },
  retry: false,
});

describe("the accept option", () => {
  it("sends Accept, and narrows the body to the media type's", async () => {
    const csv = await api.get("/v/report", { accept: "text/csv" });
    expect(lastAccept).toBe("text/csv");
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    type _csv = Expect<Equal<typeof csv.data, string>>;
    expect(csv.data).toBe("id,total\nr1,3");
    expect(csv.response.headers.get("content-type")).toStartWith("text/csv");
  });

  it("narrows to the JSON body under its media type", async () => {
    const json = await api.get("/v/report", { accept: "application/json" });
    expect(lastAccept).toBe("application/json");
    if (!json.ok) throw new Error("expected a 200");
    type _json = Expect<Equal<typeof json.data, { id: string; total: number }>>;
    expect(json.data).toEqual(report);
  });

  it("leaves the body the union of the media types without it, and sends no Accept of its own", async () => {
    const any = await api.get("/v/report");
    expect(lastAccept).toBeNull();
    if (!any.ok) throw new Error("expected a 200");
    type _any = Expect<
      Equal<typeof any.data, { id: string; total: number } | string>
    >;
    expect(any.data).toEqual(report);
  });

  it("wins over an Accept the call's headers set", async () => {
    const csv = await api.get("/v/report", {
      accept: "text/csv",
      headers: { accept: "application/json" },
    });
    expect(lastAccept).toBe("text/csv");
    if (!csv.ok) throw new Error("expected a 200");
    expect(csv.data).toBe("id,total\nr1,3");
  });

  it("takes only the route's declared media types", async () => {
    // @ts-expect-error text/html is not a media type the route declares
    await api.get("/v/report", { accept: "text/html" }).catch(() => undefined);
    // A route with one media type per status takes any media type.
    const who = await api.get("/v/who/:kind", {
      params: { kind: "user" },
      accept: "application/vnd.example+json",
    });
    expect(lastAccept).toBe("application/vnd.example+json");
    expect(who.ok).toBe(true);
  });
});

describe("a result's headers", () => {
  it("are the response's, typed by the status's declared ones", async () => {
    const made = await api.post("/v/users");
    expect(made.ok && made.status).toBe(201);
    if (!made.ok) return;
    type _location = Expect<Equal<typeof made.headers.location, string>>;
    type _other = Expect<
      Equal<(typeof made.headers)["x-trace"], string | undefined>
    >;
    expect(made.headers.location).toBe("/v/users/1");
    expect(made.headers["x-trace"]).toBe("t1");
    expect(made.headers["content-type"]).toStartWith("application/json");
    // Control: the plain object agrees with the Response it was read from.
    expect(made.headers.location).toBe(made.response.headers.get("location")!);
  });

  it("join a header sent several times, as Headers.get joins it", async () => {
    const traced = await api.get("/v/trace");
    if (!traced.ok) throw new Error("expected a 200");
    type _trace = Expect<Equal<(typeof traced.headers)["x-trace"], string>>;
    expect(traced.headers["x-trace"]).toBe("a, b");
    expect(traced.headers["x-trace"]).toBe(
      traced.response.headers.get("x-trace")!,
    );
  });

  it("type an error status's declared headers too", async () => {
    const busy = await api.post("/v/users", { headers: { "x-busy": "1" } });
    expect(busy.status).toBe(429);
    if (busy.ok || busy.status !== 429) return;
    type _retry = Expect<Equal<(typeof busy.headers)["retry-after"], string>>;
    // @ts-expect-error -- a 429 declares no location: it is an optional extra
    type _noLocation = Expect<Equal<typeof busy.headers.location, string>>;
    expect(busy.headers["retry-after"]).toBe("30");
    expect(busy.headers.location).toBeUndefined();
  });
});

describe("a tagged union's body", () => {
  it("narrows on its tag", async () => {
    const who = await api.get("/v/who/:kind", { params: { kind: "team" } });
    if (!who.ok) throw new Error("expected a 200");
    if (who.data.kind === "team") {
      type _name = Expect<Equal<typeof who.data.name, string>>;
      expect(who.data.name).toBe("core");
    } else {
      // @ts-expect-error -- a "user" member has no name
      void who.data.name;
      throw new Error("expected the team member");
    }
  });
});

/** The issues `schema` reports for `value`, each its path joined with dots. */
async function issuesOf(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
): Promise<string[]> {
  if (schema === undefined) throw new Error("no schema");
  const result = await schema["~standard"].validate(value);
  return (result.issues ?? []).map((issue) =>
    (issue.path ?? [])
      .map((part) => (typeof part === "object" ? part.key : part))
      .join("."),
  );
}

describe("the generated modules check a tagged union by its tag", () => {
  const sources = {
    "zod/mini": miniSchemas,
    zod: classicSchemas,
    arktype: arktypeSchemas,
  };
  for (const [name, source] of Object.entries(sources)) {
    it(name, async () => {
      const body = source["POST /api/shapes"]?.body as
        StandardSchemaV1 | undefined;
      expect(await issuesOf(body, { kind: "circle", radius: 1 })).toEqual([]);
      // The tag picks the member, so the issue is that member's own field.
      expect(await issuesOf(body, { kind: "square", radius: 1 })).toEqual([
        "side",
      ]);
      expect((await issuesOf(body, { kind: "triangle" })).length).toBe(1);
    });
  }

  it("a plain union reports the union, not the member (the control)", async () => {
    const plain = zodMini.union([
      zodMini.looseObject({
        kind: zodMini.literal("circle"),
        radius: zodMini.number(),
      }),
      zodMini.looseObject({
        kind: zodMini.literal("square"),
        side: zodMini.number(),
      }),
    ]);
    expect(await issuesOf(plain, { kind: "square", radius: 1 })).toEqual([""]);
  });
});
