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
import { BunRouter, defineRoutes, returns, validate } from "@bunnery/common";
import { z } from "zod";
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
