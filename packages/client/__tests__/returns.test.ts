/**
 * A `defineRoutes()` registry whose handlers `returns()` marks, read by
 * `createClient` over @bunnery/common's `RoutesOf`: a route that declares no
 * `responses` takes its handler's return type as its `200`, so the client's
 * `data` is typed from the handler with no declaration and no generated
 * file. Each case also runs the request in process (`router.fetch`) and
 * checks that what arrives is what the type says: a `Date` field as its
 * ISO string, a string as text, a number as JSON.
 *
 * Every `@ts-expect-error` is a negative control: `bun test --check` fails
 * on an unused one.
 */
import { describe, expect, it } from "bun:test";
import type { RoutesOf } from "@bunnery/common";
import {
  BunRouter,
  defineRoutes,
  reply,
  returns,
  validate,
} from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { z } from "zod";
import { generateRoutes } from "../lib/codegen/index";
import { createClient } from "../lib/index";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

interface User {
  id: string;
  name: string;
  born: Date;
}

const users = defineRoutes("/users", (r) => ({
  greet: r.get(
    "/greet",
    returns(() => "hello"),
  ),
  double: r.get(
    "/double",
    validate({ query: z.object({ n: z.coerce.number() }) }),
    returns((req) => req.query.n * 2),
  ),
  // After the static paths, which `:id` would otherwise match first.
  getUser: r.get(
    "/:id",
    returns(async (req): Promise<User> => ({
      id: req.params.id,
      name: "Ada",
      born: new Date(Date.UTC(1815, 11, 10)),
    })),
  ),
}));

const app = new BunRouter();
app.use(users.mount, users.router);
const api = createClient<RoutesOf<typeof users>>({
  baseUrl: "http://app.test",
  fetch: (request) => app.fetch(request),
  retry: false,
});

describe("returns() handlers in a defineRoutes() registry, read by createClient", () => {
  it("types an object's 200 from the handler, after JSON, and receives it", async () => {
    const r = await api.get("/users/:id", { params: { id: "7" } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    type _data = Expect<
      Equal<typeof r.data, { id: string; name: string; born: string }>
    >;
    type _status = Expect<Equal<typeof r.status, 200>>;
    // @ts-expect-error a Date field arrives as a string
    type _born = Expect<Equal<typeof r.data.born, Date>>;
    expect(r.status).toBe(200);
    expect(r.data).toEqual({
      id: "7",
      name: "Ada",
      born: "1815-12-10T00:00:00.000Z",
    });
  });

  it("types a returned string as text, and receives it as text/plain", async () => {
    const r = await api.get("/users/greet");
    if (!r.ok) throw new Error(`expected a 200, got ${r.status}`);
    type _data = Expect<Equal<typeof r.data, string>>;
    // @ts-expect-error text, not a number
    type _notNumber = Expect<Equal<typeof r.data, number>>;
    expect(r.response.headers.get("content-type")).toBe(
      "text/plain;charset=utf-8",
    );
    expect(r.data).toBe("hello");
  });

  it("types a returned number after a validator that declares no responses", async () => {
    const r = await api.get("/users/double", { query: { n: 21 } });
    if (!r.ok) throw new Error(`expected a 200, got ${r.status}`);
    type _data = Expect<Equal<typeof r.data, number>>;
    expect(r.data).toBe(42);
    // @ts-expect-error the query's wire type is the coercion's output, a number
    const _wrongQuery = () => api.get("/users/double", { query: { n: "21" } });
  });
});

const NotFound = z.object({ code: z.literal("NOT_FOUND") });
const Item = z.object({ id: z.string(), born: z.date() });

const items = defineRoutes("/items", (r) => ({
  // A status per outcome with reply(), no table: the statuses come from the
  // return type.
  find: r.get(
    "/:id",
    returns((req) =>
      req.params.id === "missing"
        ? reply(404, { code: "NOT_FOUND" as const })
        : req.params.id === "empty"
          ? reply(204)
          : { id: req.params.id, born: new Date(Date.UTC(2000, 0, 1)) },
    ),
  ),
  // A table: the statuses come from it, and so does the document.
  tabled: r.get(
    "/tabled/:id",
    returns({ 200: Item, 404: NotFound }, (req) =>
      req.params.id === "missing"
        ? reply(404, { code: "NOT_FOUND" })
        : { id: req.params.id, born: new Date(Date.UTC(2000, 0, 1)) },
    ),
  ),
}));

const itemsApp = new BunRouter();
itemsApp.use(items.mount, items.router);
const itemsApi = createClient<RoutesOf<typeof items>>({
  baseUrl: "http://app.test",
  fetch: (request) => itemsApp.fetch(request),
  retry: false,
});

describe("reply() and returns(table, handler), read by createClient", () => {
  it("narrows a reply's status to its body", async () => {
    const r = await itemsApi.get("/items/:id", { params: { id: "missing" } });
    expect(r.ok).toBe(false);
    if (!r.ok && r.status === 404) {
      type _error = Expect<Equal<typeof r.error, { code: "NOT_FOUND" }>>;
      // @ts-expect-error the 404 body is the reply's, not a string
      type _control = Expect<Equal<typeof r.error, string>>;
      expect(r.error.code).toBe("NOT_FOUND");
    } else {
      throw new Error(`expected a 404, got ${r.status}`);
    }
  });

  it("types the plain value as the 200 and a bodiless reply as undefined", async () => {
    const found = await itemsApi.get("/items/:id", { params: { id: "7" } });
    if (!found.ok || found.status !== 200) throw new Error("expected a 200");
    type _data = Expect<Equal<typeof found.data, { id: string; born: string }>>;
    expect(found.data).toEqual({ id: "7", born: "2000-01-01T00:00:00.000Z" });
    const empty = await itemsApi.get("/items/:id", { params: { id: "empty" } });
    if (!empty.ok || empty.status !== 204) throw new Error("expected a 204");
    type _empty = Expect<Equal<typeof empty.data, undefined>>;
    expect(empty.response.status).toBe(204);
  });

  it("narrows a table route's 404 too", async () => {
    const r = await itemsApi.get("/items/tabled/:id", {
      params: { id: "missing" },
    });
    if (r.ok || r.status !== 404)
      throw new Error(`expected a 404, got ${r.status}`);
    type _error = Expect<Equal<typeof r.error, { code: "NOT_FOUND" }>>;
    expect(r.error).toEqual({ code: "NOT_FOUND" });
  });

  it("the document a table route serves generates the same statuses", () => {
    const { document } = generateOpenApi(itemsApp, {
      title: "T",
      version: "1",
    });
    const { code } = generateRoutes(
      document as unknown as Record<string, unknown>,
    );
    const start = code.indexOf('"GET /items/tabled/:id": {');
    expect(start).toBeGreaterThan(-1);
    const block = code.slice(start, code.indexOf("\n  };", start));
    const responses = block.slice(block.indexOf("responses: {"));
    expect(responses).toContain("200: {");
    expect(responses).toContain("404: {");
    expect(responses).toContain('code: "NOT_FOUND";');
    // Control: a status the table does not declare is not generated.
    expect(responses).not.toContain("410:");
  });
});
