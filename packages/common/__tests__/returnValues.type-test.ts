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
  RouterHandler,
} from "../lib/types/general";
import type { ResponsesOfReturn } from "../lib/types/returnTyping";
import type { ParamsDictionary } from "../lib/types/routeParams";
import { z } from "zod";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { PayloadTooLargeError } from "../lib/BunRequest";
import { BunRouter } from "../lib/BunRouter";
import { validate } from "../lib/BunValidate";
import type { RoutesOf } from "../lib/defineRoutes";
import { defineRoutes } from "../lib/defineRoutes";
import type { Jsonify } from "../lib/utils/native";
import type { Reply } from "../lib/reply";
import { reply } from "../lib/reply";
import { returns } from "../lib/returnValues";
import { ServeStaticError } from "../lib/serveStatic";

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

/* --- reply(): a status per outcome ----------------------------------- */

const Account = z.object({ id: z.string(), born: z.date() });
const NotFound = z.object({ code: z.literal("NOT_FOUND") });
interface AccountRow {
  id: string;
  born: Date;
}
declare const account: AccountRow;
declare function pick(): boolean;

// The literal status and body are kept, readonly removed.
export const notFound = reply(404, { code: "NOT_FOUND" });
type _replyType = Expect<
  Equal<typeof notFound, Reply<404, { code: "NOT_FOUND" }>>
>;
type _bodiless = Expect<Equal<ReturnType<typeof reply<204>>, Reply<204>>>;
// @ts-expect-error a Response carries its own status
reply(200, new Response("x"));

// ResponsesOfReturn: each reply's status, a plain value's 200; two replies
// with one status join.
type Mixed =
  | Reply<404, { code: "NOT_FOUND" }>
  | Reply<404, { code: "GONE_AWAY" }>
  | Reply<204>
  | AccountRow
  | undefined;
type _mixed = Expect<
  Equal<
    ResponsesOfReturn<Mixed>,
    {
      200: AccountRow;
      404: { code: "NOT_FOUND" } | { code: "GONE_AWAY" };
      204: undefined;
    }
  >
>;
type _nothing = Expect<Equal<ResponsesOfReturn<undefined>, { 200: unknown }>>;
type _onlyReply = Expect<
  Equal<ResponsesOfReturn<Reply<201, { id: "x" }>>, { 201: { id: "x" } }>
>;

/* --- RoutesOf over reply(), returned errors and tables ---------------- */

export const replies = defineRoutes("/r", (r) => ({
  many: r.get(
    "/:id",
    returns(async () =>
      pick()
        ? reply(404, { code: "NOT_FOUND" as const })
        : pick()
          ? reply(404, { code: "GONE_AWAY" as const })
          : pick()
            ? reply(204)
            : account,
    ),
  ),
  // A returned error with a literal status joins the table, its body unknown.
  errs: r.post(
    "/",
    returns(() => (pick() ? new PayloadTooLargeError(10) : account)),
  ),
  // A constructed ServeStaticError keeps its literal; a union adds each.
  statics: r.put(
    "/",
    returns(() =>
      pick()
        ? new ServeStaticError(404)
        : pick()
          ? new ServeStaticError(pick() ? 400 : 403)
          : account,
    ),
  ),
  // A thrown one does not: TypeScript has no checked exceptions.
  thrown: r.patch(
    "/",
    returns(() => {
      if (pick()) throw new PayloadTooLargeError(10);
      return account;
    }),
  ),
  // A plain Error has no status: it adds nothing.
  plainError: r.delete(
    "/",
    returns(() => (pick() ? new Error("x") : account)),
  ),
}));
type Replies = RoutesOf<typeof replies>;
type Many = Replies["GET /r/:id"];
type _many = Expect<
  Equal<
    Many["responses"],
    {
      200: AccountRow;
      404: { code: "NOT_FOUND" } | { code: "GONE_AWAY" };
      204: undefined;
    }
  >
>;
// A Date field arrives a string; a bodiless status is undefined.
type _many200 = Expect<Equal<Many["receive"][200], Jsonify<AccountRow>>>;
type _many204 = Expect<Equal<Many["receive"][204], undefined>>;
type _manyNotFound = Expect<
  Equal<Many["receive"][404], { code: "NOT_FOUND" } | { code: "GONE_AWAY" }>
>;
type _errs = Expect<Equal<keyof Replies["POST /r/"]["responses"], 200 | 413>>;
type _errsBody = Expect<Equal<Replies["POST /r/"]["responses"][413], unknown>>;
type _statics = Expect<
  Equal<keyof Replies["PUT /r/"]["responses"], 200 | 400 | 403 | 404>
>;
type _thrown = Expect<Equal<keyof Replies["PATCH /r/"]["responses"], 200>>;
type _plainError = Expect<
  Equal<Replies["DELETE /r/"]["responses"], { 200: AccountRow }>
>;
type _manyControl = Expect<
  // @ts-expect-error the 404 bodies are the replies', not a string
  Equal<Many["responses"][404], string>
>;

export const tabled = defineRoutes("/t", (r) => ({
  // The table is the route's responses, with req typed from the path.
  one: r.get(
    "/:id",
    returns({ 200: Account, 404: NotFound }, (req) =>
      req.params.id === "x" ? reply(404, { code: "NOT_FOUND" }) : account,
    ),
  ),
  // With a validator's table: both, joined.
  both: r.post(
    "/:id",
    validate({}, { responses: { 400: NotFound } }),
    returns({ 200: Account }, () => account),
  ),
  // A table-less returns() after a validator's table is held to it.
  held: r.put(
    "/:id",
    validate({}, { responses: { 200: Account, 404: NotFound } }),
    returns(() => (pick() ? reply(404, { code: "NOT_FOUND" }) : account)),
  ),
}));
type Tabled = RoutesOf<typeof tabled>;
type _tabledKeys = Expect<
  Equal<keyof Tabled["GET /t/:id"]["receive"], 200 | 404>
>;
type _tabled404 = Expect<
  Equal<Tabled["GET /t/:id"]["receive"][404], { code: "NOT_FOUND" }>
>;
type _tabled200 = Expect<
  Equal<Tabled["GET /t/:id"]["receive"][200], { id: string; born: string }>
>;
type _bothKeys = Expect<
  Equal<keyof Tabled["POST /t/:id"]["receive"], 200 | 400>
>;
type _heldKeys = Expect<
  Equal<keyof Tabled["PUT /t/:id"]["receive"], 200 | 404>
>;

defineRoutes("/x", (r) => ({
  overlap: r.post(
    "/",
    validate({}, { responses: { 200: Account } }),
    // @ts-expect-error a status both tables declare
    returns({ 200: Account }, () => account),
  ),
  undeclared: r.put(
    "/",
    validate({}, { responses: { 200: Account } }),
    // @ts-expect-error a reply whose status the validator does not declare
    returns(() => reply(410)),
  ),
  error: r.patch(
    "/",
    validate({}, { responses: { 200: Account } }),
    // @ts-expect-error an error whose status the validator does not declare
    returns(() => new PayloadTooLargeError(1)),
  ),
}));

/* --- returns(table, handler) checks the handler ----------------------- */

export const tableOk = returns({ 200: Account, 404: NotFound }, () =>
  pick() ? reply(404, { code: "NOT_FOUND" }) : account,
);
export const shorthand = returns(Account, () => account);
export const declaredError = returns({ 200: Account, 413: null }, () =>
  pick() ? new PayloadTooLargeError(1) : account,
);
export const noPlainValue = returns({ 404: NotFound }, () =>
  reply(404, { code: "NOT_FOUND" }),
);
// @ts-expect-error 410 is not in the table
returns({ 200: Account, 404: NotFound }, () => reply(410));
// @ts-expect-error the 404 body is not NotFound's input
returns({ 200: Account, 404: NotFound }, () => reply(404, { code: "NOPE" }));
// @ts-expect-error no 200 is declared, so a plain value is refused
returns({ 404: NotFound }, () => account);
// @ts-expect-error 413 is not declared
returns({ 200: Account }, () => new PayloadTooLargeError(10));
// @ts-expect-error the 200 drifts from the schema
returns(Account, () => ({ id: 1, born: new Date() }));

/* --- Statement routes: the verb overloads check a returns() handler -- */

const routes = new BunRouter();
// A validator's table holds a table-less returns() handler.
routes.get(
  "/a/:id",
  validate(
    { query: z.object({ n: z.coerce.number() }) },
    { responses: { 200: Account, 404: NotFound } },
  ),
  returns((req) => {
    const n: number = req.query.n;
    if (n === 0) return reply(404, { code: "NOT_FOUND" });
    return { id: req.params.id, born: new Date() };
  }),
);
routes.get(
  "/b",
  validate({}, { responses: { 200: Account } }),
  // @ts-expect-error the returned body drifts from the declared 200
  returns(() => ({ id: 1 })),
);
routes.get(
  "/c",
  validate({}, { responses: { 200: Account } }),
  // @ts-expect-error a reply whose status the validator does not declare
  returns(() => reply(404, { code: "NOT_FOUND" })),
);
routes.get(
  "/d",
  validate({}, { responses: { 200: Account } }),
  // @ts-expect-error a status both tables declare
  returns({ 200: Account }, () => account),
);
// What must still compile: no responses declared, no validator, a plain
// handler before, a table with req typed from the path, a spread.
routes.get(
  "/e",
  validate({}),
  returns(() => ({ id: 1 })),
);
routes.get(
  "/f",
  returns(() => ({ id: 1 })),
);
routes.get(
  "/g",
  (_req, _res, next) => next(),
  returns(() => 1),
);
routes.get(
  "/h/:id",
  returns({ 200: Account, 404: NotFound }, (req) =>
    req.params.id === "x" ? reply(404, { code: "NOT_FOUND" }) : account,
  ),
);
routes.get(
  "/i/:id",
  validate({ query: z.object({ n: z.coerce.number() }) }),
  returns({ 200: Account }, async (req) => ({
    id: `${req.params.id}${req.query.n}`,
    born: new Date(),
  })),
);
const middleware: RouterHandler = (_req, _res, next) => next();
const stack: RouterHandler[] = [middleware, middleware];
routes.get("/j", ...stack);
// Nine callbacks before a marked handler still compile (a plain one fills
// the validator's place).
routes.get(
  "/k",
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  returns(() => 1),
);
// The refused shapes, each with its workaround.
routes.get(
  "/l",
  // @ts-expect-error a marked 4-argument error handler on a verb route
  returns((_err: unknown, _req: unknown, _res: unknown, _next: unknown) => 1),
);
routes.use(
  "/l",
  returns((_err: unknown, _req: unknown, _res: unknown, _next: unknown) => 1),
);
routes.get(
  "/m",
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  // @ts-expect-error ten callbacks before a marked handler
  returns(() => 1),
);
routes.get(
  "/m",
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  middleware,
  returns(() => 1) as RouterHandler,
);

// A plain middleware before the handler: the handler is typed as the untyped
// overloads type it, as before returns() checks existed.
routes.get(
  "/n/:id",
  (_req, _res, next) => next(),
  (req, res) => {
    type _params = Expect<Equal<typeof req.params, ParamsDictionary>>;
    type _paramsControl = Expect<
      // @ts-expect-error not the path's params after a plain middleware
      Equal<typeof req.params, { id: string }>
    >;
    void res.end();
  },
);
// Explicit type arguments still type a handler with no validator.
routes.post<"/o/:id", { body: { reason: string } }>("/o/:id", (req, res) => {
  type _body = Expect<Equal<typeof req.body, { reason: string }>>;
  type _id = Expect<Equal<typeof req.params, { id: string }>>;
  void res.end();
});
