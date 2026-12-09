/**
 * Compile-time assertions for `returns(handler)`: it gives the handler back
 * with its own type, so a route's typing reaches an inline handler through
 * it (`req.params` from the path, `req.query` from a validator), in a
 * router, an adapter and a `defineRoutes()` registry, and a 4-argument error
 * handler stays one. In a registry, what the handler returns is the route's
 * `200` when it declares no `responses`, and is held to the declared `200`
 * when it does. Checked by `bun run check` (`bun check`), never by
 * `bun test`. Every `@ts-expect-error` is a negative control: if the error
 * stops appearing, the check fails on the unused directive.
 */
import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import type {
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "../lib/types/general";
import { z } from "zod";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import type { RoutesOf } from "../lib/defineRoutes";
import { defineRoutes } from "../lib/defineRoutes";
import type { Jsonify } from "../lib/utils/native";
import { returns } from "../lib/returnValues";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;

// The handler comes back with its own type.
const plain = (_req: BunRequest, _res: BunResponse) => ({ id: "1" });
export const marked = returns(plain);
// Its own type, plus the phantom `RoutesOf` reads.
type _same = Expect<
  Equal<typeof marked, typeof plain & { readonly __returns?: { id: string } }>
>;
type _callable = Expect<Equal<ReturnType<typeof marked>, { id: string }>>;
export const asyncMarked = returns(async () => [1, 2]);
type _async = Expect<Equal<ReturnType<typeof asyncMarked>, Promise<number[]>>>;
// @ts-expect-error not a function
returns({ id: "1" });

// The path's params reach an inline handler, on a router and an adapter.
const router = new BunRouter();
router.get(
  "/users/:id",
  returns((req) => {
    const id: string = req.params.id;
    // @ts-expect-error the path has no `name` param
    void req.params.name;
    // @ts-expect-error a param is a string
    const wrong: number = req.params.id;
    return { id, wrong };
  }),
);
const app = new BunHttpAdapter();
app.get(
  "/orders/:orderId",
  returns(async (req) => ({ orderId: req.params.orderId })),
);

// A validator's output reaches it too.
app.get(
  "/search",
  validate({ query: z.object({ page: z.coerce.number() }) }),
  returns((req) => {
    const page: number = req.query.page;
    // @ts-expect-error the coerced page is a number
    const text: string = req.query.page;
    return { page, text };
  }),
);

// In a registry.
export const users = defineRoutes("/users", (r) => ({
  get: r.get(
    "/:id",
    returns((req) => ({ id: req.params.id })),
  ),
}));

// A 4-argument error handler stays an error handler.
app.use(
  returns(((err: unknown, _req, res, _next) => {
    res.status(500);
    return { error: String(err) };
  }) satisfies RouterErrorMiddlewareHandler),
);
export const errorHandler = returns(
  (_err: unknown, _req: BunRequest, _res: BunResponse, _next: NextFunction) =>
    "x",
);
type _arity = Expect<Equal<Parameters<typeof errorHandler>["length"], 4>>;

/* --- RoutesOf: the returned type is the 200 --------------------------- */

interface UserRow {
  id: string;
  name: string;
  born: Date;
}
declare const row: UserRow;
declare function pick(): boolean;

export const inferred = defineRoutes("/u", (r) => ({
  // A plain object: the 200, received after JSON (the Date as a string).
  one: r.get(
    "/:id",
    returns(() => row),
  ),
  // A promise's value, awaited; what sends nothing (`undefined`, `res`) and
  // a returned error (the error handlers answer it) are not the 200's body.
  some: r.get(
    "/some/:id",
    returns(async (req, res) => {
      if (req.params.id === "none") return undefined;
      if (req.params.id === "created") return res.status(201);
      if (pick()) return new Error("nope");
      return row;
    }),
  ),
  text: r.get(
    "/text",
    returns(() => (pick() ? "a" : "b")),
  ),
  count: r.get(
    "/count",
    returns(() => 42),
  ),
  raw: r.get(
    "/raw",
    returns(() => new Response("x")),
  ),
  bytes: r.get(
    "/bytes",
    returns(() => new Uint8Array([1])),
  ),
  // A union holding a Response: the whole body is opaque to a client.
  either: r.get(
    "/either",
    returns(() => (pick() ? row : new Response("x"))),
  ),
  // A validator with no `responses`: the return type still fills the 200.
  validated: r.get(
    "/v/:id",
    validate({ params: z.object({ id: z.coerce.number() }) }),
    returns((req) => ({ id: req.params.id })),
  ),
  // Unmarked: unchanged.
  unmarked: r.get("/unmarked", (_req, res) => res.json(row)),
  // Marked, but nothing it returns is a body.
  silent: r.get(
    "/silent",
    returns((_req, res) => {
      res.json(row);
    }),
  ),
}));
type Inferred = RoutesOf<typeof inferred>;

type One = Inferred["GET /u/:id"];
type _oneResponses = Expect<Equal<One["responses"], { 200: UserRow }>>;
type _oneReceive = Expect<
  Equal<One["receive"][200], { id: string; name: string; born: string }>
>;
type _oneJsonify = Expect<Equal<One["receive"][200], Jsonify<UserRow>>>;
type _oneStatuses = Expect<Equal<keyof One["receive"], 200>>;

type Some = Inferred["GET /u/some/:id"];
type _someResponses = Expect<Equal<Some["responses"], { 200: UserRow }>>;

// `returns()` keeps the handler's literal return types.
type _text = Expect<
  Equal<Inferred["GET /u/text"]["responses"], { 200: "a" | "b" }>
>;
type _textReceive = Expect<
  Equal<Inferred["GET /u/text"]["receive"], { 200: "a" | "b" }>
>;
type _count = Expect<
  Equal<Inferred["GET /u/count"]["receive"], { 200: number }>
>;
type _raw = Expect<
  Equal<Inferred["GET /u/raw"]["responses"], { 200: Response }>
>;
type _rawReceive = Expect<
  Equal<Inferred["GET /u/raw"]["receive"], { 200: unknown }>
>;
type _bytes = Expect<Equal<Inferred["GET /u/bytes"]["receive"], { 200: Blob }>>;
type _either = Expect<
  Equal<Inferred["GET /u/either"]["receive"], { 200: unknown }>
>;
type _validated = Expect<
  Equal<Inferred["GET /u/v/:id"]["receive"][200], { id: number }>
>;
type _unmarked = Expect<
  Equal<Inferred["GET /u/unmarked"]["responses"], { 200: unknown }>
>;
type _unmarkedReceive = Expect<
  Equal<Inferred["GET /u/unmarked"]["receive"], { 200: unknown }>
>;
type _silent = Expect<
  Equal<Inferred["GET /u/silent"]["receive"], { 200: unknown }>
>;
// Negative control: a different body is not equal.
type _control = Expect<
  // @ts-expect-error the 200 is the returned row, not a string
  Equal<One["responses"], { 200: string }>
>;

/* --- RoutesOf: a declared 200 wins, and holds the handler to it ------- */

const UserSchema = z.object({ id: z.string(), name: z.string() });

export const declared = defineRoutes("/d", (r) => ({
  // What the declared 200 takes, and what sends nothing, compile.
  ok: r.get(
    "/:id",
    validate({}, { responses: { 200: UserSchema, 404: null } }),
    returns(async (req, res) => {
      if (req.params.id === "x") return res.status(404).end();
      if (pick()) return undefined;
      if (pick()) return new Error("boom");
      return { id: req.params.id, name: "Ada" };
    }),
  ),
  // A text 200 takes a string.
  text: r.get(
    "/text",
    validate(
      {},
      { responses: { 200: { content: { "text/plain": z.string() } } } },
    ),
    returns(() => "hello"),
  ),
  drift: r.get(
    "/drift",
    validate({}, { responses: { 200: UserSchema } }),
    // @ts-expect-error `name` must be a string: the declared 200's input
    returns(() => ({ id: "1", name: 2 })),
  ),
  missing: r.get(
    "/missing",
    validate({}, { responses: { 200: UserSchema } }),
    // @ts-expect-error the declared 200 needs `name`
    returns(() => ({ id: "1" })),
  ),
  no200: r.post(
    "/",
    validate({}, { responses: { 201: UserSchema } }),
    // @ts-expect-error no 200 is declared, so a plain value has nowhere to go
    returns(() => ({ id: "1", name: "Ada" })),
  ),
  textDrift: r.get(
    "/text-drift",
    validate(
      {},
      { responses: { 200: { content: { "text/plain": z.string() } } } },
    ),
    // @ts-expect-error a text 200 takes a string, not an object
    returns(() => ({ id: "1" })),
  ),
  // An unmarked handler is not held to it (its `res` is).
  unmarked: r.get(
    "/unmarked",
    validate({}, { responses: { 200: UserSchema } }),
    (_req, res) => res.json({ id: "1", name: "Ada" }),
  ),
}));
type Declared = RoutesOf<typeof declared>;
type _declaredReceive = Expect<
  Equal<Declared["GET /d/:id"]["receive"][200], { id: string; name: string }>
>;
type _declared404 = Expect<
  Equal<Declared["GET /d/:id"]["receive"][404], undefined>
>;
type _declaredText = Expect<
  Equal<Declared["GET /d/text"]["receive"][200], string>
>;
