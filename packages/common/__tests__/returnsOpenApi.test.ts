import type { ResponseSchemas } from "../lib/responseValidation";
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import { defineRoutes } from "../lib/defineRoutes";
import { generateOpenApi } from "../lib/docs";
import { reply } from "../lib/reply";
import { chunks, opaque, variants } from "../lib/responseBodies";
import { returns } from "../lib/returnValues";
import { listRoutes } from "../lib/routeModel";

/**
 * `generateOpenApi` over `returns(table, handler)`: a table is the route's
 * declared responses, so it is documented exactly as the same table given
 * to a validator's `responses` is, status for status, whatever the table
 * holds (several statuses, `null`, headers, several media types, text,
 * streams, downloads, `variants()`, the single-schema shorthand). The
 * router's `commonResponses`, a mount, a `defineRoutes()` registry and
 * `describe()` reach it as they reach a validator's table.
 *
 * `listRoutes()` reads the same table.
 *
 * The client side of the round trip (a generated map against `RoutesOf`)
 * is in @bunnery/client's `__tests__/codegen/returns.test.ts` and
 * `returnsParity.type-test.ts`.
 */

const Item = z.object({ id: z.string(), name: z.string() });
const NotFound = z.object({ code: z.literal("NOT_FOUND") });
const Problem = z.object({ problem: z.string() });

/** The OpenAPI operation object of `method path` in `router`'s document. */
function operation(
  router: BunRouter,
  path: string,
  method = "get",
): Record<string, unknown> {
  const { document } = generateOpenApi(router, { title: "t", version: "1" });
  const paths = document.paths as Record<
    string,
    Record<string, Record<string, unknown>>
  >;
  const found = paths[path]?.[method];
  if (found === undefined) {
    throw new Error(`${method.toUpperCase()} ${path} is not documented`);
  }
  return found;
}

/** The `responses` of `GET /x`, declared with `returns(table, handler)`. */
function viaReturns(table: ResponseSchemas, options = {}): unknown {
  const router = new BunRouter(options);
  router.get(
    "/x",
    returns(table, () => undefined),
  );
  return operation(router, "/x").responses;
}

/** The `responses` of `GET /x`, the same table declared by a validator. */
function viaValidator(table: ResponseSchemas, options = {}): unknown {
  const router = new BunRouter(options);
  router.get("/x", validate({}, { responses: table }), (_req, res) =>
    res.end(),
  );
  return operation(router, "/x").responses;
}

const tables: Record<string, ResponseSchemas> = {
  "several statuses and a bodiless one": {
    200: Item,
    404: NotFound,
    410: null,
  },
  "declared response headers": {
    201: {
      headers: z.object({ location: z.string() }),
      content: { "application/json": Item },
    },
  },
  "two media types under one status": {
    200: { content: { "application/json": Item, "text/csv": z.string() } },
  },
  "a text body": { 200: { content: { "text/plain": z.string() } } },
  "an NDJSON stream": {
    200: {
      content: {
        "application/x-ndjson": chunks(Item, { framing: "ndjson" }),
      },
    },
  },
  "a download": { 200: opaque("application/pdf"), 404: NotFound },
  "variants()": {
    200: variants(
      {
        admin: {
          content: {
            "application/json": z.object({
              id: z.string(),
              secret: z.string(),
            }),
          },
        },
        user: { content: { "application/json": Item } },
      },
      { by: { header: "x-view" } },
    ),
  },
  "a discriminated union": {
    200: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("user"), id: z.string() }),
      z.object({ kind: z.literal("team"), name: z.string() }),
    ]),
  },
};

describe("returns(table, handler) in OpenAPI: documented as a validator's table", () => {
  for (const [name, table] of Object.entries(tables)) {
    it(name, () => {
      const documented = viaReturns(table);
      expect(documented).toEqual(viaValidator(table));
      expect(Object.keys(documented as object).sort()).toEqual(
        Object.keys(table).sort(),
      );
    });
  }

  it("the single-schema shorthand is the 200", () => {
    const router = new BunRouter();
    router.get(
      "/x",
      returns(Item, () => ({ id: "1", name: "Ada" })),
    );
    expect(operation(router, "/x").responses).toEqual(
      viaValidator({ 200: Item }),
    );
  });

  it("with the router's commonResponses merged under it", () => {
    const options = { commonResponses: { 500: Problem } };
    const documented = viaReturns({ 200: Item }, options);
    expect(Object.keys(documented as object).sort()).toEqual(["200", "500"]);
    expect(documented).toEqual(viaValidator({ 200: Item }, options));
  });

  it('under responseValidation: "error", as under "off"', () => {
    const table = { 200: Item, 404: NotFound };
    expect(viaReturns(table, { responseValidation: "error" })).toEqual(
      viaReturns(table),
    );
  });

  it("the comparison can fail: a different table documents differently (negative control)", () => {
    expect(viaReturns({ 200: Item, 404: NotFound })).not.toEqual(
      viaValidator({ 200: Item, 404: Problem }),
    );
    expect(viaReturns({ 200: Item })).not.toEqual(
      viaValidator({ 200: Item, 404: NotFound }),
    );
  });
});

describe("returns(table, handler) in OpenAPI: where the route sits", () => {
  it("in a mounted sub-router, under the mount's path", () => {
    const users = new BunRouter();
    users.get(
      "/:id",
      returns({ 200: Item, 404: NotFound }, (req) =>
        req.params.id === "0" ? reply(404, { code: "NOT_FOUND" }) : undefined,
      ),
    );
    const app = new BunRouter();
    app.use("/users", users);
    const responses = operation(app, "/users/{id}").responses as object;
    expect(Object.keys(responses).sort()).toEqual(["200", "404"]);
  });

  it("in a defineRoutes() registry, named by its property", () => {
    const registry = defineRoutes("/items", (r) => ({
      findItem: r.get(
        "/:id",
        returns({ 200: Item, 404: NotFound }, () => undefined),
      ),
    }));
    const app = new BunRouter();
    app.use(registry.mount, registry.router);
    const found = operation(app, "/items/{id}");
    expect(found.operationId).toBe("findItem");
    expect(Object.keys(found.responses as object).sort()).toEqual([
      "200",
      "404",
    ]);
  });

  it("describe()'s response description is kept beside the table's schema", () => {
    const router = new BunRouter();
    router
      .get(
        "/x",
        returns({ 200: Item }, () => undefined),
      )
      .describe({ responses: { 200: { description: "The item." } } });
    const responses = operation(router, "/x").responses as Record<
      string,
      { description?: string; content?: object }
    >;
    expect(responses["200"]?.description).toBe("The item.");
    expect(responses["200"]?.content).toBeDefined();
  });

  it("a POST with a request body keeps both sides", () => {
    const router = new BunRouter();
    router.post(
      "/items",
      validate({ body: z.object({ name: z.string() }) }),
      returns({ 201: Item, 400: Problem }, () => undefined),
    );
    const found = operation(router, "/items", "post");
    expect(found.requestBody).toBeDefined();
    expect(Object.keys(found.responses as object).sort()).toEqual([
      "201",
      "400",
    ]);
  });
});

describe("returns(table, handler) in listRoutes()", () => {
  it("lists the table's statuses, as a validator's", () => {
    const table = { 200: Item, 404: NotFound, 410: null };
    const viaTable = new BunRouter();
    viaTable.get(
      "/x",
      returns(table, () => undefined),
    );
    const viaValidate = new BunRouter();
    viaValidate.get("/x", validate({}, { responses: table }), (_req, res) =>
      res.end(),
    );
    const keys = (router: BunRouter) =>
      listRoutes(router).find((route) => route.key === "GET /x")?.contract
        ?.sides.outbound?.keys;
    expect(keys(viaTable)).toEqual(["200", "404", "410"]);
    expect(keys(viaTable)).toEqual(keys(viaValidate));
  });
});
