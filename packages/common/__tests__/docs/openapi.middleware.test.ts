/**
 * A middleware that documents the routes it covers: the `x-` extensions it
 * carries under `Symbol.for("@bunnery/common.operationExtensions")`, in
 * `listRoutes()` and on the operations of `generateOpenApi()`.
 * @bunnery/encryption's `encryptedRoute()` writes its own that way.
 */
import type { RouterMiddlewareHandler } from "../../lib/types/general";
import { describe, expect, it } from "bun:test";
import { BunRouter } from "../../lib/BunRouter";
import { generateOpenApi } from "../../lib/docs";
import { listRoutes } from "../../lib/routeModel";

/** A middleware that carries `extensions`. */
const documented = (
  extensions: Record<string, unknown>,
): RouterMiddlewareHandler =>
  Object.assign(
    ((_req, _res, next) => next()) satisfies RouterMiddlewareHandler,
    { [Symbol.for("@bunnery/common.operationExtensions")]: extensions },
  );

/** A handler of its own: `.describe()` is kept by the handler. */
const handler = (): RouterMiddlewareHandler => (_req, res) => {
  res.send("ok");
};

/** `x-mark` of every operation, and the warnings. */
function marksOf(router: BunRouter) {
  const { document, warnings } = generateOpenApi(router, {
    title: "t",
    version: "1",
  });
  const marks: Record<string, unknown> = {};
  for (const [path, item] of Object.entries(
    document.paths as Record<string, Record<string, Record<string, unknown>>>,
  ))
    for (const [method, operation] of Object.entries(item))
      marks[`${method} ${path}`] = operation["x-mark"];
  return { marks, warnings: warnings.map(({ message }) => message) };
}

describe("a middleware's own extensions", () => {
  it("are on every route it covers, and on no other", () => {
    const router = new BunRouter();
    const inner = new BunRouter();
    inner.get("/deep/:id", handler());
    router.get("/before", handler());
    router.use("/api", documented({ "x-mark": "api" }));
    router.get("/api/a", handler());
    router.post("/api/b", documented({ "x-mark": "route" }), handler());
    router.use("/api/mounted", inner);
    router.get("/after", handler());
    router.get("/own", documented({ "x-mark": "own" }), handler());
    const { marks, warnings } = marksOf(router);
    expect(marks).toEqual({
      "get /before": undefined,
      "get /api/a": "api",
      "post /api/b": "route", // the innermost wins
      "get /api/mounted/deep/{id}": "api",
      "get /after": undefined,
      "get /own": "own",
    });
    expect(warnings.filter((text) => text.includes("x-mark"))).toEqual([]);
    const listed = listRoutes(router);
    expect(listed.map(({ extensions }) => extensions?.["x-mark"])).toEqual([
      undefined,
      "api",
      "route",
      "api",
      undefined,
      "own",
    ]);
    expect("extensions" in listed[0]).toBe(false);
  });

  it("are read from a callback's reflect-metadata too, under the same key", () => {
    const key = Symbol.for("@bunnery/common.operationExtensions");
    const wrapped = handler();
    const both = Object.assign(handler(), { [key]: { "x-mark": "property" } });
    const router = new BunRouter();
    router.get("/wrapped", wrapped);
    router.get("/both", both);
    router.get("/neither", handler());
    const expected = (mark: string | undefined) => ({
      "get /wrapped": mark,
      "get /both": "property",
      "get /neither": undefined,
    });
    // As without the polyfill, which a Nest application always loads.
    const reflect = Reflect as { getMetadata?: unknown };
    const before = Object.getOwnPropertyDescriptor(reflect, "getMetadata");
    delete reflect.getMetadata;
    try {
      expect(marksOf(router).marks).toEqual(expected(undefined));
      reflect.getMetadata = (asked: unknown, target: unknown) =>
        asked === key && (target === wrapped || target === both)
          ? { "x-mark": "metadata" }
          : undefined;
      expect(marksOf(router).marks).toEqual(expected("metadata"));
    } finally {
      delete reflect.getMetadata;
      if (before !== undefined)
        Object.defineProperty(reflect, "getMetadata", before);
    }
  });

  it("win over a hand-written one, which is said", () => {
    const router = new BunRouter();
    router
      .get("/a", documented({ "x-mark": 1 }), handler())
      .describe({ extensions: { "x-mark": 2 } });
    router.get("/b", handler()).describe({ extensions: { "x-mark": 2 } });
    const { marks, warnings } = marksOf(router);
    expect(marks).toEqual({ "get /a": 1, "get /b": 2 });
    expect(warnings.filter((text) => text.includes("x-mark"))).toEqual([
      ".describe() extensions set \"x-mark\", which the route's middleware also sets; the route's middleware wins",
    ]);
  });

  it("are read from the route's own callbacks alone when its path cannot be replayed, with a warning", () => {
    const router = new BunRouter();
    router.use(documented({ "x-mark": "all" }));
    router.get("/:id(\\d+)", handler());
    router.get("/x/:id(\\d+)", documented({ "x-mark": "own" }), handler());
    const { marks, warnings } = marksOf(router);
    expect(Object.values(marks)).toEqual([undefined, "own"]);
    expect(warnings.join("\n")).toContain(
      "the middleware before it was not replayed",
    );
  });
});
