/**
 * The `defineRoutes` registry: a group of routes declared as data — an object
 * whose every property is one named definition — instead of statements.
 *
 * It is **a helper over `.describe()`**: each verb call on the builder
 * registers the route on a fresh `BunRouter`, exactly as the same call would
 * on any router, and the property name the definition is returned under
 * becomes the route's `operationId` (`describe({ operationId })`). Nothing
 * else changes — the router, its verb overloads and the generated documents
 * are untouched, and `generate-verb-overloads.ts --check` stays green because
 * no overload changes.
 *
 * The registry exists **for inference**: the
 * returned object's type carries every definition, so `RoutesOf` reads the
 * same flat map generation emits, with no generated file. It is not *instead
 * of* generation — statement-style routes remain the default, and
 * `generateOpenApi`/`listRoutes` read a registry's routes like any others
 * (with their `operationId`s already named, no annotation needed).
 *
 * ```ts
 * export const users = defineRoutes("/users", (r) => ({
 *   get: r.get("/:id", validate({ params: IdParams }), handler),
 *   create: r.post("/", validate({ body: NewUser }), createHandler),
 * }));
 * app.use(users.mount, users.router);        // an ordinary sub-router mount
 * export type Api = RoutesOf<typeof users>;  // the flat map, keyed "VERB /path"
 * ```
 *
 * A definition documents itself with its own chainable `describe()`
 * ({@link RouteDef.describe}): `r.get(…).describe({ summary, errors, cache })`.
 */
import type { ValidatorMiddleware } from "./BunValidate";
import { BunRouter } from "./BunRouter";
import type { DtoClass } from "./classDto";
import type { WireInput } from "./contract/model";
import type { RouteDoc } from "./docs/routeDoc";
import type {
  Marked,
  ReceivedOfReturn,
  ResponseHeadersOfReturn,
  ResponseHeadersOfTable,
  ResponsesOfReturn,
  ReturnsChecked,
  Tabled,
} from "./types/returnTyping";
import { attachRouteDoc } from "./docs/routeDoc";
import type { RouterHandler } from "./types/general";
import type { RouteCallback } from "./utils/route";
import type {
  InferResponses,
  HasSeveralMedia,
  ReceivedMedia,
  ReceivedResponses,
  ReceivedStream,
} from "./types/responseTyping";
import type { ExtractRouteParams } from "./types/routeParams";
import type {
  EmptyShape,
  MountedHandler,
  ResolveParams,
  ResolveQuery,
} from "./types/routeTyping";
import type { StandardSchemaV1 } from "./types/standardSchema";
import { isArray, isFunction, isObject } from "./utils/native";

/**
 * One named route of a registry: what a builder verb returns and what
 * `build` returns a record of.
 *
 * `method` and `path` are literal-typed — the path already carries the
 * registry's mount, so a definition alone answers the key its flat-map entry
 * sits under (`"${method} ${path}"`). `callbacks` are the route's own
 * callbacks (the validator and the handler), in registration order. The
 * `__shape` and `__schemas` properties are phantom carriers of the
 * validator's shape and schemas — the same ones `ValidatorMiddleware`
 * advertises — and never exist at runtime; {@link RoutesOf} reads them.
 *
 * @typeParam TMethod The HTTP method, upper-case; `"ALL"` for an `all()`
 *   definition.
 * @typeParam TPath The full path: the registry's mount joined with the path
 *   as written on the builder.
 * @typeParam TShape The validator's advertised shape, `EmptyShape` when the
 *   definition declares no validator.
 * @typeParam TSchemas The validator's schemas (its `__schemas` phantom, for
 *   the sender's view); `unknown` when the definition declares no validator.
 * @typeParam TReturns What the handler returns, when `returns()` marked it
 *   (its `__returns` phantom, awaited); `never` when it is not marked.
 * @typeParam TTable The responses table `returns(table, handler)` declared
 *   (its `__responses` phantom); `undefined` when it declared none (a
 *   definition always says which; the default only matches any).
 */
export interface RouteDef<
  TMethod extends string = string,
  TPath extends string = string,
  TShape = EmptyShape,
  // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
  TSchemas = unknown,
  // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
  TReturns = unknown,
  // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
  TTable = unknown,
> {
  /** The HTTP method, upper-case; `"ALL"` for an `all()` definition. */
  readonly method: TMethod;
  /** The full path — the registry's mount joined with the path as written. */
  readonly path: TPath;
  /** The route's own callbacks (the validator, then the handler), in order. */
  readonly callbacks: readonly RouteCallback[];
  /** Phantom carrier of the validated shape; never present at runtime. */
  readonly __shape?: TShape;
  /**
   * Phantom carrier of the validator's schemas, from which {@link RoutesOf}
   * derives the sender's and receiver's views; never present at runtime.
   */
  readonly __schemas?: TSchemas;
  /**
   * Phantom carrier of what a `returns()` handler returns, from which
   * {@link RoutesOf} derives the route's `200` when it declares no
   * `responses`; never present at runtime.
   */
  readonly __returns?: TReturns;
  /**
   * Phantom carrier of the responses table `returns(table, handler)`
   * declared, from which {@link RoutesOf} reads the route's responses;
   * never present at runtime.
   */
  readonly __table?: TTable;
  /**
   * Documents this route, chainably — `BunRouter.describe()` for a
   * definition, taking the same {@link RouteDoc} (`summary`, `description`,
   * `tags`, `operationId`, `deprecated`, `hidden`, `request`, `responses`,
   * `security`, `errors`, `cache`, `extensions`, …) and writing to the same
   * store, the route's terminal callback, so the doc survives mounting:
   *
   * ```ts
   * const users = defineRoutes("/users", (r) => ({
   *   getUser: r
   *     .get("/:id", validate({ params: IdParams }), handler)
   *     .describe({ summary: "Read one user", errors: ["NOT_FOUND"], cache: { tags: ["user:{id}"] } }),
   * }));
   * ```
   *
   * **Merge order**, per top-level key, last write winning (a nested object
   * such as `cache` is replaced whole, not merged): the doc the terminal
   * callback already carries, then the registry's property name as
   * `operationId`, then each `describe()` in call order. So an explicit
   * `describe()` wins over both, and `describe({ operationId })` renames the
   * operation in the documents (a client's `api.op` follows the documents;
   * `RoutesOf` keys by method and path, so its types do not change). The
   * order is the same whether `describe()` is chained inside `build` or
   * called on the returned registry.
   *
   * It changes nothing but the documents: the definition's types, and so
   * its `RoutesOf` entry, are unchanged — `errors` narrow a generated
   * client's error codes (from `x-bun-errors`), never the inferred map.
   * Gotchas, both `BunRouter.describe()`'s: a terminal callback reused by
   * another route shares this doc, and a call after the registry is mounted
   * reaches the documents without moving the parent router's
   * `routesVersion`.
   *
   * @returns The same definition, with its types unchanged.
   * @throws TypeError when `doc` is not an object (or is an array).
   */
  readonly describe: (doc: RouteDoc) => this;
}

/**
 * The definitions whose `describe()` named an `operationId`: the registry's
 * property name yields to it (see {@link RouteDef.describe}'s merge order).
 */
const explicitOperationIds = new WeakSet<object>();

/**
 * A builder-made {@link RouteDef}. `describe()` lives on the prototype, so a
 * definition's own properties stay its data: `method`, `path`, `callbacks`.
 */
class Definition<
  TMethod extends string,
  TPath extends string,
> implements RouteDef<TMethod, TPath> {
  /** The HTTP method, upper-case; `"ALL"` for an `all()` definition. */
  readonly method: TMethod;
  /** The full path — the registry's mount joined with the path as written. */
  readonly path: TPath;
  /** The route's own callbacks (the validator, then the handler), in order. */
  readonly callbacks: readonly RouteCallback[];

  /**
   * @param method The HTTP method, upper-case.
   * @param path The full path, mount included.
   * @param callbacks The callbacks the route registered with, in order.
   */
  constructor(
    method: TMethod,
    path: TPath,
    callbacks: readonly RouteCallback[],
  ) {
    this.method = method;
    this.path = path;
    this.callbacks = callbacks;
  }

  describe(doc: RouteDoc): this {
    if (typeof doc !== "object" || doc === null || isArray(doc)) {
      throw new TypeError("describe(): expected a RouteDoc object");
    }
    const terminal = readTerminal(this.callbacks.at(-1));
    if (terminal === undefined) {
      throw new TypeError(
        "describe(): the route has no terminal callback to document",
      );
    }
    attachRouteDoc(terminal, doc);
    if (doc.operationId !== undefined) {
      explicitOperationIds.add(this);
    }
    return this;
  }
}

/** `value` when a doc can be attached to it (a function or an object), else `undefined`. */
function readTerminal(value: unknown): object | undefined {
  return typeof value === "function" ||
    (typeof value === "object" && value !== null)
    ? value
    : undefined;
}

/**
 * A handler as a verb takes it: what `returns()` gives back carries the
 * handler's return type in a `__returns` phantom, which the verb reads into
 * `TReturns`.
 */
type ReturningHandler<
  TMount extends string,
  TPath extends string,
  TShape,
  TReturns,
  TTable,
> = MountedHandler<TMount, EmptyShape, TPath, TShape> & {
  /** What a `returns()` handler returns (`returns()`'s phantom); never present at runtime. */
  readonly __returns?: TReturns;
  /** The table `returns(table, handler)` declared (its phantom); never present at runtime. */
  readonly __responses?: TTable;
};

/**
 * One verb on the builder {@link defineRoutes} hands to `build`. The two
 * forms mirror the router's own verb calls — `(path, handler)` and
 * `(path, validator, handler)` — and type the handler through the same
 * `MountedHandler` the generated overloads use, so `req.params` comes from
 * the path literal (the mount's params included) and `req.query`/`req.body`
 * from the validator.
 *
 * A `returns()` handler's return type is read into the definition
 * (`TReturns`, `never` for a handler `returns()` did not mark), and so is
 * the table `returns(table, handler)` declared (`TTable`). Where the
 * validator declares `responses`, a table-less `returns()` handler must
 * return what they allow ({@link ReturnsAllowedBy}), and a table must not
 * declare a status they declare, or the call does not compile
 * ({@link ReturnsChecked}).
 */
interface DefineVerb<TMount extends string, TMethod extends string> {
  <TPath extends string, TShape = EmptyShape, TReturns = never, TTable = never>(
    path: TPath,
    handler: ReturningHandler<TMount, TPath, TShape, TReturns, TTable>,
  ): RouteDef<
    TMethod,
    `${TMount}${TPath}`,
    TShape,
    // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
    unknown,
    Marked<TReturns>,
    Tabled<TTable>
  >;
  <
    TPath extends string,
    TShape = EmptyShape,
    // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
    TSchemas = unknown,
    TReturns = never,
    TTable = never,
  >(
    path: TPath,
    validator: ValidatorMiddleware<TShape> & {
      /** The validator's schemas (`validate()`'s phantom); never present at runtime. */
      readonly __schemas?: TSchemas;
    },
    handler: ReturningHandler<TMount, TPath, TShape, TReturns, TTable> &
      ReturnsChecked<TShape, TReturns, TTable>,
  ): RouteDef<
    TMethod,
    `${TMount}${TPath}`,
    TShape,
    TSchemas,
    Marked<TReturns>,
    Tabled<TTable>
  >;
}

/**
 * The builder `build` receives: the six common verbs, each registering on the
 * registry's router and answering the {@link RouteDef} it defined.
 */
interface RouteBuilder<TMount extends string> {
  readonly get: DefineVerb<TMount, "GET">;
  readonly post: DefineVerb<TMount, "POST">;
  readonly put: DefineVerb<TMount, "PUT">;
  readonly delete: DefineVerb<TMount, "DELETE">;
  readonly patch: DefineVerb<TMount, "PATCH">;
  readonly all: DefineVerb<TMount, "ALL">;
}

/** The property names the registry's return reserves for itself. */
const RESERVED_KEYS = ["mount", "router"] as const;

/**
 * Declares a group of routes as data: `build` receives a builder whose verb
 * methods mirror the router's (`r.get(path, [validator], handler)`), each
 * call registering on a fresh `BunRouter` and answering its {@link RouteDef}.
 * The record `build` returns — property name to definition — is the
 * registry's route table: each property name becomes the route's
 * `operationId`, recorded with `.describe()`'s own store, so its rules apply
 * (a doc keyed on the terminal callback; a duplicate operation id is
 * `generateOpenApi`'s `ConfigError`, never a rename — except the same
 * registry at a later mount, whose ids `generateOpenApi` suffixes with its
 * mount: `getUser`, then `getUserV2` at `/v2/users`). A definition's own
 * `describe()` ({@link RouteDef.describe}) adds the rest of its doc, and wins
 * over the property name when it names an `operationId` itself.
 *
 * The return is that record plus two reserved properties: `mount`, the mount
 * path as given, and `router`, the fresh router the routes registered on —
 * mounted as an ordinary sub-router:
 *
 * ```ts
 * const users = defineRoutes("/users", (r) => ({ … }));
 * app.use(users.mount, users.router);
 * ```
 *
 * The inner router takes no options, deliberately: a registry is declared for
 * where it will be mounted, and its parent's options apply once it is.
 *
 * `RoutesOf<typeof users>` turns the return into the flat map a typed client
 * is built over.
 *
 * @throws TypeError when `mount` is not a string, when `build` is not a
 *   function, when the returned record uses a reserved property name
 *   (`"mount"`, `"router"`), or when a property is not a definition the
 *   builder made (no terminal callback to document).
 */
export function defineRoutes<
  const TMount extends string,
  const TDefs extends Record<string, RouteDef>,
>(
  mount: TMount,
  build: (routes: RouteBuilder<TMount>) => TDefs,
): TDefs & { readonly mount: TMount; readonly router: BunRouter<TMount> } {
  if (typeof mount !== "string") {
    throw new TypeError("defineRoutes(): the mount must be a string");
  }
  if (!isFunction(build)) {
    throw new TypeError("defineRoutes(): build must be a function");
  }

  const router = new BunRouter<TMount>();
  const builder: RouteBuilder<TMount> = {
    get: makeVerb("GET", mount, (path, callbacks) => {
      router.get(path, ...callbacks);
    }),
    post: makeVerb("POST", mount, (path, callbacks) => {
      router.post(path, ...callbacks);
    }),
    put: makeVerb("PUT", mount, (path, callbacks) => {
      router.put(path, ...callbacks);
    }),
    delete: makeVerb("DELETE", mount, (path, callbacks) => {
      router.delete(path, ...callbacks);
    }),
    patch: makeVerb("PATCH", mount, (path, callbacks) => {
      router.patch(path, ...callbacks);
    }),
    all: makeVerb("ALL", mount, (path, callbacks) => {
      router.all(path, ...callbacks);
    }),
  };

  const defs = build(builder);
  for (const key of RESERVED_KEYS) {
    if (Object.hasOwn(defs, key)) {
      throw new TypeError(
        `defineRoutes(): "${key}" is a reserved property of the registry; name the route something else`,
      );
    }
  }
  for (const [name, def] of Object.entries(defs)) {
    const terminal = readTerminal(
      isObject(def) ? def.callbacks.at(-1) : undefined,
    );
    if (terminal === undefined) {
      throw new TypeError(
        `defineRoutes(): "${name}" is not a definition the builder made — it has no terminal callback to document`,
      );
    }
    // An explicit `describe({ operationId })` wins over the property name,
    // whether it ran inside `build` (before this) or runs later (after).
    if (!explicitOperationIds.has(def)) {
      attachRouteDoc(terminal, { operationId: name });
    }
  }

  return { ...defs, mount, router };
}

/** Builds one verb of the registry's builder. */
function makeVerb<TMount extends string, TMethod extends string>(
  method: TMethod,
  mount: TMount,
  register: (path: string, callbacks: RouterHandler[]) => void,
): DefineVerb<TMount, TMethod> {
  const define = (
    path: string,
    ...callbacks: RouterHandler[]
  ): RouteDef<TMethod, string> => {
    register(path, callbacks);
    return new Definition(method, `${mount}${path}`, callbacks);
  };
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- one function behind the verb's two call signatures: the router's own verb overloads check each call's callbacks
  return define as DefineVerb<TMount, TMethod>;
}

/**
 * The flat route map of a registry — the same shape generation emits, keyed
 * `"VERB /full/path"` — read off `typeof` a `defineRoutes` return:
 *
 * ```ts
 * const users = defineRoutes("/users", (r) => ({
 *   get: r.get("/:id", validate({ params: IdParams }), handler),
 * }));
 * type Api = RoutesOf<typeof users>;
 * // { "GET /users/:id": { params: { id: string }; query: …; body: …; responses: … } }
 * ```
 *
 * Each entry carries the **server's** view of the route — `params` from the
 * validator's parsed params when it declared them, else the full path's
 * captures; `query` the validator's parsed query (else the untyped parser
 * output); `body` the parsed body (else `undefined`); `responses` the
 * declared response map, as the handler's `res` is held to it (else, for a
 * handler marked with `returns()`, `{ 200: R }` with `R` the body type it
 * returns, and `{ 200: unknown }` otherwise) — and the two views a typed
 * client reads:
 *
 * - `send`, what a **sender** is held to: `params`, `query`, `headers` and
 *   `body`, each the schema's `WireInput` (a field's input, or its output
 *   where a coercion's input is `unknown`; a defaulted key optional). A part
 *   with no schema is the path's captures (`params`), `Record<never, never>`
 *   (`query`, `headers`) or `undefined` (`body`). Cookies are not a call
 *   option (the browser sends them). A `transform` hook changes the handler's
 *   view, never this one.
 * - `receive`, what a **receiver** gets, per declared status: a JSON body's
 *   `Jsonify` of the schema's wire input (a `Date` field arrives a
 *   `string`), or of its output when the validator sets
 *   `responseOutput: "parsed"`; a byte body (`opaque()` included) a
 *   `Blob`; a `chunks()` stream an `AsyncIterable` (of each NDJSON line's
 *   JSON, or of the raw bytes); `undefined` for a status declared bodiless;
 *   when nothing is declared, `{ 200: unknown }`, or for a `returns()`
 *   handler its returned body as a client receives it (an object after
 *   JSON, a string as it is, bytes as a `Blob`, a `Response` `unknown`).
 *   A router-wide `responseOutput` is invisible to the types; declare it on
 *   the validator.
 * - `stream: "sse"` and `events`, when a 2xx status declares an `sse()`
 *   body: each event's data as a client receives it (`undefined` for a
 *   `null` event, the `Jsonify` of its schema's wire input, or under
 *   `data: "text"` the text: its schema's type when that is a string,
 *   `string` otherwise), so a typed client's `sse()` reads the route. The
 *   status's `receive` body stays `unknown` (the client reads no body for
 *   it).
 * - `responseHeaders`, when a status declares response headers: each such
 *   status's headers by lower-case name, from the declared `headers` (a
 *   `variants()` status's left out), or with no declared responses from a
 *   `returns()` handler's `reply()` headers, each a `string`.
 * - `responseMedia`, when some declared status has two or more media types:
 *   each status's bodies by media type, as `receive` types each.
 *
 * The reserved `mount` and `router` properties of the registry contribute no
 * entry.
 *
 * Pure type: it exists at compile time only.
 *
 * @typeParam T The registry's type — `typeof` a `defineRoutes` return.
 */
export type RoutesOf<T = Record<string, RouteDef>> = {
  [K in keyof T as RouteKeyOf<T[K]>]: RouteEntryOf<T[K]>;
};

/** The key a definition's entry sits under, `"VERB /full/path"`; `never` for anything else. */
type RouteKeyOf<D> =
  D extends RouteDef<infer M extends string, infer P extends string, unknown>
    ? `${M} ${P}`
    : never;

/** One entry of the flat map; `never` for a property that is not a definition. */
type RouteEntryOf<D> =
  D extends RouteDef<string, infer P, infer S, infer X, infer Rt, infer Tb>
    ? WithStream<
        {
          params: ResolveParams<P, S>;
          query: ResolveQuery<S>;
          body: S extends { body: infer B } ? B : undefined;
          responses: [DeclaredOf<X>] extends [undefined]
            ? [Tb] extends [undefined]
              ? ResponsesOfReturn<Rt>
              : InferResponses<Tb>
            : S extends { responses: infer R }
              ? [Tb] extends [undefined]
                ? R
                : Joined<R, InferResponses<Tb>>
              : never;
          send: SendView<P, RequestSchemasOf<X>>;
          receive: [Declared<X, Tb>] extends [undefined]
            ? ReceivedOfReturn<Rt>
            : ReceivedResponses<Declared<X, Tb>, OutputOf<X>>;
        },
        ([Declared<X, Tb>] extends [undefined]
          ? EmptyShape
          : ReceivedStream<Declared<X, Tb>>) &
          WithResponseHeaders<
            [Declared<X, Tb>] extends [undefined]
              ? ResponseHeadersOfReturn<Rt>
              : ResponseHeadersOfTable<Declared<X, Tb>>
          > &
          ([Declared<X, Tb>] extends [undefined]
            ? EmptyShape
            : WithResponseMedia<ReceivedMedia<Declared<X, Tb>, OutputOf<X>>>)
      >
    : never;

/**
 * `{ responseHeaders: H }` when `H` names a status, `{}` otherwise: an entry
 * carries response headers only when some status has them, as the client
 * generator writes them.
 */
type WithResponseHeaders<H> = [keyof H] extends [never]
  ? EmptyShape
  : {
      /**
       * The response headers each status declares (or, with no declared
       * responses, its `reply()`s give), by lower-case name: what a client
       * reads on arrival.
       */
      responseHeaders: H;
    };

/**
 * `{ responseMedia: M }` when some status declares two or more media types,
 * `{}` otherwise, as the client generator writes it.
 */
type WithResponseMedia<M> = [HasSeveralMedia<M>] extends [never]
  ? EmptyShape
  : {
      /**
       * Each status's bodies by media type, as a client receives each: what
       * a typed client's `accept` option narrows a body to.
       */
      responseMedia: M;
    };

/** The `responses` schemas a validator's `__schemas` declare; `undefined` for none. */
type DeclaredOf<X> = X extends { responses: infer RS } ? RS : undefined;

/** The validator's `responseOutput`; `undefined` when it sets none or there is no validator. */
type OutputOf<X> = X extends { responseOutput: infer O } ? O : undefined;

/**
 * A route's declared response schemas: the validator's and the `returns()`
 * table's, joined (they declare no status in common); `undefined` when
 * neither declares any.
 */
type Declared<X, Tb> = [DeclaredOf<X>] extends [undefined]
  ? Tb
  : [Tb] extends [undefined]
    ? DeclaredOf<X>
    : Joined<DeclaredOf<X>, Tb>;

/** Two tables with no key in common, as one object type. */
type Joined<A, B> = {
  [K in keyof A | keyof B]: K extends keyof A
    ? A[K]
    : K extends keyof B
      ? B[K]
      : never;
};

/**
 * An entry with an event stream's `stream` and `events` added when its 2xx
 * response is an `sse()` declaration, and left as it is otherwise (so a
 * route that streams no events keeps exactly the shape it had).
 */
type WithStream<E, T> = [keyof T] extends [never] ? E : E & T;

/** The request schemas a validator's `__schemas` phantom recorded; none for anything else. */
type RequestSchemasOf<X> = X extends { request: infer S } ? S : EmptyShape;

/** What a sender is held to for one request schema: a DTO's instance, a schema's `WireInput`. */
type SendOf<V> =
  V extends DtoClass<infer T>
    ? T
    : V extends StandardSchemaV1
      ? WireInput<V>
      : never;

/** One request part's sender view: `SendOf` its schema, `F` when it has none. */
type SendPart<S, K extends string, F> = S extends {
  [P in K]: infer V extends StandardSchemaV1 | DtoClass;
}
  ? SendOf<V>
  : F;

/** A route's sender view: each part's wire input. */
interface SendView<P extends string, S> {
  /** The path params: the schema's wire input, else the path's captures. */
  params: SendPart<S, "params", ExtractRouteParams<P>>;
  /** The query: the schema's wire input, else no keys. */
  query: SendPart<S, "query", EmptyShape>;
  /** The request headers: the schema's wire input, else no keys. */
  headers: SendPart<S, "headers", EmptyShape>;
  /** The body: the schema's wire input, else `undefined`. */
  body: SendPart<S, "body", undefined>;
}
