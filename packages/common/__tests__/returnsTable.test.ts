import type { BunRouterOptions } from "../lib/BunHttpAdapter";
import type {
  RouterErrorMiddlewareHandler,
  RouterHandler,
} from "../lib/types/general";
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import { generateOpenApi } from "../lib/docs";
import { ConfigError } from "../lib/errors";
import { reply } from "../lib/reply";
import { ResponseValidationError } from "../lib/responseValidation";
import { returns } from "../lib/returnValues";

/**
 * `returns(table, handler)`: the table checks what the route sends, as a
 * validator's `responses` do, under the router's `responseValidation`;
 * it is merged with a validator's own table into one check; and it is the
 * route's documented responses.
 *
 * Each body that drifts from the table is a cast past the types, which
 * refuse it at compile time (`returnValues.type-test.ts`).
 */

const User = z.object({ id: z.string() });
const NotFound = z.object({ code: z.literal("NOT_FOUND") });
const Problem = z.object({ problem: z.string() });

/** Renders a refused response as a 500 naming its first issue; anything else as a 500 with its message. */
const renderRefusal = ((error: unknown, _req, res, _next) => {
  res
    .status(500)
    .json(
      error instanceof ResponseValidationError
        ? { refused: error.issues[0]?.message }
        : { handled: error instanceof Error ? error.message : String(error) },
    );
}) satisfies RouterErrorMiddlewareHandler;

/** A router with `options`, refusals rendered by {@link renderRefusal} once `finish()` is called. */
function routerWith(options: BunRouterOptions = {}) {
  const router = new BunRouter(options);
  return {
    router,
    finish: () => {
      router.use(renderRefusal);
      return router;
    },
  };
}

/** `path`'s status and JSON body. */
async function answer(router: BunRouter, path: string, method = "GET") {
  const response = await router.fetch(path, { method });
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? undefined : JSON.parse(text),
  };
}

describe("returns(table, handler): the response check", () => {
  it('under responseValidation: "error", a body that drifts from the table is refused', async () => {
    const { router, finish } = routerWith({ responseValidation: "error" });
    router.get(
      "/ok",
      returns({ 200: User }, () => ({ id: "a" })),
    );
    router.get(
      "/drift",
      returns({ 200: User }, () => ({ id: 1 }) as unknown as { id: string }),
    );
    finish();
    expect(await answer(router, "/ok")).toEqual({
      status: 200,
      body: { id: "a" },
    });
    const drift = await answer(router, "/drift");
    expect(drift.status).toBe(500);
    expect(drift.body.refused).toBeString();
  });

  it("under the default (off), the same drift is sent unchecked (negative control)", async () => {
    const { router, finish } = routerWith();
    router.get(
      "/drift",
      returns({ 200: User }, () => ({ id: 1 }) as unknown as { id: string }),
    );
    finish();
    expect(await answer(router, "/drift")).toEqual({
      status: 200,
      body: { id: 1 },
    });
  });

  it("each reply() is checked against its status, and an undeclared status is refused", async () => {
    const { router, finish } = routerWith({ responseValidation: "error" });
    router.get(
      "/:mode",
      returns({ 200: User, 404: NotFound, 410: null }, (req) => {
        switch (req.params.mode) {
          case "missing":
            return reply(404, { code: "NOT_FOUND" });
          case "gone":
            return reply(410);
          case "wrong":
            return reply(404, { code: "NOPE" } as unknown as {
              code: "NOT_FOUND";
            });
          case "undeclared":
            return reply(409 as 404, { code: "NOT_FOUND" });
          default:
            return { id: req.params.mode };
        }
      }),
    );
    finish();
    expect(await answer(router, "/missing")).toEqual({
      status: 404,
      body: { code: "NOT_FOUND" },
    });
    expect(await answer(router, "/gone")).toEqual({
      status: 410,
      body: undefined,
    });
    expect(await answer(router, "/u1")).toEqual({
      status: 200,
      body: { id: "u1" },
    });
    expect((await answer(router, "/wrong")).status).toBe(500);
    expect(await answer(router, "/undeclared")).toEqual({
      status: 500,
      body: { refused: "This status is not declared (200, 404, 410)" },
    });
  });

  it("one schema is shorthand for { 200: schema }", async () => {
    const { router, finish } = routerWith({ responseValidation: "error" });
    router.get(
      "/ok",
      returns(User, () => ({ id: "a" })),
    );
    router.get(
      "/drift",
      returns(User, () => ({ id: 1 }) as unknown as { id: string }),
    );
    finish();
    expect((await answer(router, "/ok")).status).toBe(200);
    expect((await answer(router, "/drift")).status).toBe(500);
  });

  it("the router's commonResponses are merged under the table", async () => {
    const { router, finish } = routerWith({
      responseValidation: "error",
      commonResponses: { 503: Problem },
    });
    router.get(
      "/busy",
      returns({ 200: User }, () =>
        // 503 is the router's, so the table's own types do not list it.
        reply(503 as 200, { problem: "busy" } as unknown as { id: string }),
      ),
    );
    finish();
    expect(await answer(router, "/busy")).toEqual({
      status: 503,
      body: { problem: "busy" },
    });
  });

  it("an inner router's table is checked under the outer router's setting", async () => {
    const inner = new BunRouter();
    inner.get(
      "/drift",
      returns({ 200: User }, () => ({ id: 1 }) as unknown as { id: string }),
    );
    const { router, finish } = routerWith({ responseValidation: "error" });
    router.use("/inner", inner);
    finish();
    expect((await answer(router, "/inner/drift")).status).toBe(500);
  });

  it("a marked error handler with a table keeps its four parameters, and is checked", async () => {
    const { router } = routerWith({ responseValidation: "error" });
    router.get("/x", () => {
      throw new Error("thrown");
    });
    router.use(
      returns({ 500: Problem }, ((err: unknown, _req, _res, _next) =>
        reply(500, {
          problem: (err as Error).message,
        })) satisfies RouterErrorMiddlewareHandler),
    );
    expect(await answer(router, "/x")).toEqual({
      status: 500,
      body: { problem: "thrown" },
    });
  });

  it("keeps the handler's parameter count where it wraps it", () => {
    const handler = returns({ 200: User }, (_req: unknown, _res: unknown) => ({
      id: "a",
    }));
    const router = new BunRouter({ responseValidation: "error" });
    router.get("/x", handler);
    expect(handler.length).toBe(2);
  });
});

describe("returns(table, handler) beside a validator's responses", () => {
  it("the two tables are checked as one", async () => {
    const { router, finish } = routerWith({ responseValidation: "error" });
    router.get(
      "/:mode",
      validate({}, { responses: { 400: Problem } }),
      returns({ 200: User }, (req) => {
        switch (req.params.mode) {
          case "bad":
            return reply(
              400 as 200,
              { problem: "bad" } as unknown as { id: string },
            );
          case "drift":
            return { id: 1 } as unknown as { id: string };
          case "undeclared":
            return reply(409 as 200, { id: "x" });
          default:
            return { id: req.params.mode };
        }
      }),
    );
    finish();
    expect(await answer(router, "/u1")).toEqual({
      status: 200,
      body: { id: "u1" },
    });
    expect(await answer(router, "/bad")).toEqual({
      status: 400,
      body: { problem: "bad" },
    });
    expect((await answer(router, "/drift")).status).toBe(500);
    expect(await answer(router, "/undeclared")).toEqual({
      status: 500,
      body: { refused: "This status is not declared (200, 400)" },
    });
  });

  it("a status both declare is a ConfigError when the route is registered", () => {
    const router = new BunRouter();
    // The types refuse the overlap too (returnValues.type-test.ts): this cast
    // reaches the run-time check.
    const overlapping = returns({ 200: User, 404: NotFound }, () => ({
      id: "a",
    })) as unknown as RouterHandler;
    expect(() =>
      router.post(
        "/users",
        validate({}, { responses: { 200: User, 404: NotFound } }),
        overlapping,
      ),
    ).toThrow(
      new ConfigError(
        "POST /users: returns() and validate() both declare responses for 200, 404; a route takes one table, so declare each status in one of them.",
      ),
    );
  });

  it("disjoint tables register (negative control)", () => {
    const router = new BunRouter();
    expect(() =>
      router.post(
        "/users",
        validate({}, { responses: { 404: NotFound } }),
        returns({ 200: User }, () => ({ id: "a" })),
      ),
    ).not.toThrow();
  });
});

describe("returns(table, handler): the documented responses", () => {
  /** The response statuses `path`'s GET operation documents. */
  function documented(router: BunRouter, path: string): string[] {
    const { document } = generateOpenApi(router, { title: "t", version: "1" });
    const paths = document.paths as Record<
      string,
      { get?: { responses?: Record<string, unknown>; summary?: string } }
    >;
    return Object.keys(paths[path]?.get?.responses ?? {}).sort();
  }

  for (const mode of ["off", "error"] as const) {
    it(`lists every status of the table (responseValidation: "${mode}")`, () => {
      const router = new BunRouter({ responseValidation: mode });
      router.get(
        "/users/:id",
        returns({ 200: User, 404: NotFound, 410: null }, () => reply(410)),
      );
      expect(documented(router, "/users/{id}")).toEqual(["200", "404", "410"]);
    });

    it(`describe() documents the route as written (responseValidation: "${mode}")`, () => {
      const router = new BunRouter({ responseValidation: mode });
      router
        .get(
          "/users",
          returns({ 200: User }, () => ({ id: "a" })),
        )
        .describe({ summary: "One user" });
      const { document } = generateOpenApi(router, {
        title: "t",
        version: "1",
      });
      const paths = document.paths as Record<
        string,
        { get?: { summary?: string } }
      >;
      expect(paths["/users"]?.get?.summary).toBe("One user");
    });
  }

  it("with a validator's table, both tables' statuses", () => {
    const router = new BunRouter();
    router.get(
      "/users",
      validate({}, { responses: { 400: Problem } }),
      returns({ 200: User }, () => ({ id: "a" })),
    );
    expect(documented(router, "/users")).toEqual(["200", "400"]);
  });

  it("a table-less returns() documents no status of its own (negative control)", () => {
    const router = new BunRouter();
    router.get(
      "/users",
      returns(() => ({ id: "a" })),
    );
    expect(documented(router, "/users")).not.toContain("404");
  });
});

describe("returns(table, handler): what it refuses", () => {
  it("a table that is not a responses table", () => {
    expect(() =>
      // @ts-expect-error a number is not a schema
      returns({ 200: 5 }, () => 1),
    ).toThrow(TypeError);
  });

  it("a handler that is not a function", () => {
    expect(() =>
      // @ts-expect-error not a function
      returns({ 200: User }, "nope"),
    ).toThrow(
      new TypeError(
        "returns(): expected a handler function after the responses table",
      ),
    );
    expect(() =>
      // @ts-expect-error not a function
      returns("nope"),
    ).toThrow(new TypeError("returns(): expected a handler function"));
  });
});
