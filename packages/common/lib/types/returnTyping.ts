/**
 * The static side of `returns()`: what a handler's return type says about
 * its route's responses, and what a `returns()` table lets a handler
 * return. `RoutesOf` and `returns()`'s signatures read these; only
 * {@link ResponsesOfReturn} is exported from the package root.
 *
 * Types only.
 */
import type { BunResponse } from "../BunResponse";
import type { DtoClass } from "../classDto";
import type { Reply } from "../reply";
import type { Jsonify } from "../utils/native";
import type { DeclaredResponseHeaders, InferResponses } from "./responseTyping";
import type { StandardSchemaV1 } from "./standardSchema";

/**
 * Any `Reply`, whatever its status, body, headers, media type and variant.
 *
 * @internal
 */
export type AnyReply = Reply<
  number,
  // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
  unknown,
  // eslint-disable-next-line no-restricted-syntax -- a type-level top: a phantom shape's widest value, which every declared shape is checked against
  unknown,
  string | undefined,
  string | undefined
>;

/** Whether `T` is a `BunResponse`, of any type arguments: what `return res.status(201)` returns. */
type IsBunResponse<T> =
  T extends BunResponse<infer _Ws, infer _Responses> ? true : false;

/**
 * What a `returns()` handler's return type `R` can send as a plain body,
 * under `200`: `R` without what sends nothing (`undefined`, `null`, `void`,
 * the response object), without `reply()`s (each carries its own status)
 * and without errors, which go to the error handlers. An error is
 * recognised by its shape, as TypeScript sees it: any object type with a
 * string `name` and `message` counts as one.
 *
 * @internal
 */
export type ReturnedBody<R> = R extends undefined | null | void
  ? never
  : R extends AnyReply
    ? never
    : R extends Error
      ? never
      : IsBunResponse<R> extends true
        ? never
        : R;

/**
 * One returned body `B` as a client receives it: no body (`undefined`) for
 * `undefined` or `null`; a `Response` is opaque (`unknown`); bytes, a `Blob`
 * or a stream arrive as a `Blob`; a string as the text it is; `FormData`,
 * `URLSearchParams`, an async iterable or a generator function as
 * `unknown`; anything else after JSON (`Jsonify`).
 *
 * @internal
 */
export type ReceivedReturn<B> = B extends undefined | null
  ? undefined
  : B extends Response
    ? unknown
    : B extends Blob | ArrayBufferView | ArrayBufferLike | ReadableStream
      ? Blob
      : B extends string
        ? B
        : B extends
              | FormData
              | URLSearchParams
              | AsyncIterable<unknown>
              | ((...args: never[]) => unknown)
          ? unknown
          : Jsonify<B>;

/** `S` when it is a literal status (or a union of them); `never` for `number`. */
type LiteralStatus<S> = number extends S ? never : S;

/** The statuses `R`'s `reply()`s answer with, where they are literals. */
type ReplyStatuses<R> =
  R extends Reply<
    infer S,
    unknown,
    unknown,
    string | undefined,
    string | undefined
  >
    ? LiteralStatus<S>
    : never;

/** The bodies of `R`'s `reply()`s with status `S`, as a union. */
type ReplyBodies<R, S> =
  R extends Reply<
    infer RS,
    infer B,
    unknown,
    string | undefined,
    string | undefined
  >
    ? RS extends S
      ? B
      : never
    : never;

/**
 * The statuses of the errors among `R` whose `status` type is a literal (or
 * a union of literals); an error whose `status` is `number`, or which has
 * none, adds nothing: its status is known only at run time.
 *
 * @internal
 */
export type ErrorStatuses<R> = R extends Error & {
  readonly status: infer S extends number;
}
  ? LiteralStatus<S>
  : never;

/** Every status `R` answers with that its type shows. */
type ReturnedStatuses<R> =
  | ReplyStatuses<R>
  | ([ReturnedBody<R>] extends [never] ? never : 200)
  | ErrorStatuses<R>;

/**
 * The response table a `returns()` handler's return type `R` (its promise's
 * value, awaited) shows, status to body:
 *
 * - each `reply(S, body)` is `S: body` (several replies with one status
 *   join into a union under it; one with no body is `undefined`);
 * - every other value but what sends nothing (`undefined`, `null`, `void`,
 *   the response object) is under `200`, a `Response` included;
 * - a returned error whose `status` type is a literal adds that status with
 *   an `unknown` body, since the error handlers write it.
 *
 * `{ 200: unknown }` when it shows none. What it cannot show: a status set
 * with `res.status()`, a `reply()` whose status is not a literal, a thrown
 * error (TypeScript has no checked exceptions) and an error whose `status`
 * is a plain `number`.
 *
 * ```ts
 * const get = async () => (found ? user : reply(404, { code: "NOT_FOUND" }));
 * type T = ResponsesOfReturn<Awaited<ReturnType<typeof get>>>;
 * // { 200: User; 404: { code: "NOT_FOUND" } }
 * ```
 *
 * Pure type: it exists at compile time only.
 *
 * @typeParam R What the handler returns, awaited.
 */
export type ResponsesOfReturn<R> = [ReturnedStatuses<R>] extends [never]
  ? { 200: unknown }
  : {
      [S in ReturnedStatuses<R>]:
        | (S extends ErrorStatuses<R> ? unknown : never)
        | ReplyBodies<R, S>
        | (S extends 200 ? ReturnedBody<R> : never);
    };

/**
 * The client's view of {@link ResponsesOfReturn}: each status's body as
 * {@link ReceivedReturn} gives it, `unknown` where the table's body is.
 *
 * @internal
 */
export type ReceivedOfReturn<R> =
  ResponsesOfReturn<R> extends infer T
    ? { [S in keyof T]: unknown extends T[S] ? unknown : ReceivedReturn<T[S]> }
    : never;

/**
 * A `returns()` table as written: a status table, or one schema (a Standard
 * Schema or a DTO class) as shorthand for `{ 200: schema }`.
 *
 * @internal
 */
export type TableOf<T> = T extends StandardSchemaV1 | DtoClass ? { 200: T } : T;

/** A table key as a status number (`"404"` and `404` alike). */
type StatusOfKey<K> = K extends number
  ? K
  : K extends `${infer N extends number}`
    ? N
    : never;

/**
 * What a handler may return against a declared map `M`
 * (`InferResponses`' form, as a validator's `responses` or a `returns()`
 * table gives it):
 *
 * - a `reply(S, body, options)` for each status `S` the map declares
 *   ({@link RepliesFor}): its body what `res.send()` takes for `S` (a JSON
 *   media type's wire input, a text one's string, nothing for a status
 *   declared `null`), held to the media type `options.type` names, the
 *   variant `options.variant` names and the status's declared headers;
 * - a plain value, what the declared `200` takes with no media type named
 *   (its JSON media types' input when it declares one), or a `Response`;
 * - what sends nothing: `undefined`, `null`, `void`, the response object;
 * - an error: one whose `status` is a literal is held to the map by
 *   {@link UndeclaredErrorStatuses}, which a union cannot express.
 *
 * @internal
 */
export type ReturnForMap<M> =
  | { [K in keyof M]: RepliesFor<StatusOfKey<K>, M[K]> }[keyof M]
  | (M extends { 200: infer Spec }
      ? (Spec extends { plain: infer B } ? B : never) | Response
      : never)
  | undefined
  | null
  | void
  | Error
  | BunResponse<object | undefined, never>;

/** The variant names a `reply()` to spec `Sp` may give: its own, or none. */
type VariantFor<Sp> = Sp extends { variant: infer N extends string }
  ? N | undefined
  : undefined;

/**
 * The headers a `reply()` to spec `Sp` may give: any (or none) when the
 * status declares none; its declared headers' wire type otherwise, so a
 * required one must be given (one it does not declare is refused by
 * {@link ReturnProblems}); a `variants()` status's, each optional, since
 * the variant's discriminant is set by the router.
 */
type HeadersFor<Sp> = Sp extends { headers: infer D }
  ? [keyof D] extends [never]
    ? Readonly<Record<string, string | readonly string[]>> | undefined
    : Sp extends { variant: string }
      ? Partial<D> | undefined
      : D
  : undefined;

/**
 * The `reply()`s a declared status `S` with spec `Sp` takes: with no `type`,
 * a body its returned values may be (`plain`); with a `type`, one of its
 * media types as written and that media type's body. A `variants()` status
 * is the union of each variant's.
 *
 * @internal
 */
export type RepliesFor<S extends number, Sp> = Sp extends {
  plain: infer P;
  media: infer Media;
}
  ? | Reply<S, P, HeadersFor<Sp>, undefined, VariantFor<Sp>>
    | {
        [T in keyof Media & string]: Reply<
          S,
          Media[T],
          HeadersFor<Sp>,
          T,
          VariantFor<Sp>
        >;
      }[keyof Media & string]
  : never;

/** The members of `R` that are replies with status `S`. */
type RepliesAt<R, S> =
  R extends Reply<
    infer RS,
    unknown,
    unknown,
    string | undefined,
    string | undefined
  >
    ? RS extends S
      ? R
      : never
    : never;

/**
 * The header names `R`'s replies give that the map `M` does not declare for
 * their status, where it declares headers; `never` when there is none.
 *
 * @internal
 */
export type UndeclaredReplyHeaders<R, M> = {
  [K in keyof M]: M[K] extends { headers: infer D; variant?: undefined }
    ? [keyof D] extends [never]
      ? never
      : RepliesAt<R, StatusOfKey<K>> extends infer Answer
        ? Answer extends { readonly headers: infer H }
          ? H extends object
            ? Exclude<keyof H, keyof D>
            : never
          : never
        : never
    : never;
}[keyof M];

/**
 * The statuses `R` answers that the map `M` declares with an `sse()` event
 * stream: a returned value cannot open one.
 *
 * @internal
 */
export type SseStatusesAnswered<R, M> = {
  [K in keyof M]: M[K] extends { sse: true }
    ? [RepliesAt<R, StatusOfKey<K>>] extends [never]
      ? StatusOfKey<K> extends 200
        ? [ReturnedBody<R>] extends [never]
          ? never
          : 200
        : never
      : StatusOfKey<K>
    : never;
}[keyof M];

/**
 * What the map `M` refuses in a handler's `reply()`s that a union of
 * allowed values cannot express: `unknown` when nothing, else a property
 * per problem, named for it, holding the names or statuses at fault, which
 * the handler lacks, so the call fails to compile on the handler:
 *
 * - a `reply()` header the status does not declare, where it declares some;
 * - an answer to a status declared with `sse()`.
 *
 * @internal
 */
export type ReplyProblems<R, M> = ([UndeclaredReplyHeaders<R, M>] extends [
  never,
]
  ? unknown
  : {
      /** The header names to declare, or not to give. */
      readonly "returns(): a reply() gives a header its status does not declare": UndeclaredReplyHeaders<
        R,
        M
      >;
    }) &
  ([SseStatusesAnswered<R, M>] extends [never]
    ? unknown
    : {
        /** The statuses to answer with res.sse() instead. */
        readonly "returns(): a status declared with sse() is answered with res.sse(), not a returned value": SseStatusesAnswered<
          R,
          M
        >;
      });

/** The statuses `R`'s replies give headers for. */
type ReplyHeaderStatuses<R> =
  R extends Reply<
    infer S,
    unknown,
    infer H,
    string | undefined,
    string | undefined
  >
    ? H extends object
      ? LiteralStatus<S>
      : never
    : never;

/** The headers of the answers `R` gives with status `S`, each a string as a client receives it (`{}` for none). */
type HeadersAt<R, S> =
  R extends Reply<
    infer RS,
    unknown,
    infer H,
    string | undefined,
    string | undefined
  >
    ? RS extends S
      ? H extends object
        ? { [K in keyof H]: string }
        : Record<never, never>
      : never
    : S extends 200
      ? [ReturnedBody<R>] extends [never]
        ? never
        : Record<never, never>
      : never;

/** Every key of a union's members. */
type AllKeys<U> = U extends unknown ? keyof U : never;

/** A union of header objects as one: a name every member gives is required, any other optional. */
type MergedHeaders<U> = {
  [K in keyof U & AllKeys<U>]: string;
} & { [K in Exclude<AllKeys<U>, keyof U>]?: string } extends infer O
  ? { [K in keyof O]: O[K] }
  : never;

/**
 * The response headers a `returns()` handler's return type `R` shows,
 * status to headers by lower-case name, each a string as a client receives
 * it: what its `reply()`s give in `options.headers` (and a
 * `reply.redirect()`'s `location`). A name only some answers with that
 * status give is optional. `{}` when none gives any.
 *
 * @internal
 */
export type ResponseHeadersOfReturn<R> = {
  [S in ReplyHeaderStatuses<R>]: MergedHeaders<HeadersAt<R, S>>;
};

/**
 * The response headers a route's declared responses `RS` show: each plain
 * status that declares `headers`, to their wire type by lower-case name.
 *
 * @internal
 */
export type ResponseHeadersOfTable<RS> = DeclaredResponseHeaders<RS>;

/**
 * What a `returns(table, handler)` handler may return: {@link ReturnForMap}
 * of the table.
 *
 * @internal
 */
export type ReturnFor<T> = ReturnForMap<InferResponses<TableOf<T>>>;

/**
 * The literal statuses of the errors among `R` that the map `M` does not
 * declare; `never` when every one is declared.
 *
 * @internal
 */
export type UndeclaredErrorStatuses<R, M> = Exclude<
  ErrorStatuses<R>,
  StatusOfKey<keyof M>
>;

/**
 * The statuses both `A` and `B` declare: a route takes one table, so a
 * status declared by a validator's `responses` and by a `returns()` table
 * is refused.
 *
 * @internal
 */
export type OverlappingStatuses<A, B> = Extract<
  StatusOfKey<keyof A>,
  StatusOfKey<keyof B>
>;

/**
 * The `TTable` a verb records: `undefined` when the handler declared no table.
 *
 * @internal
 */
export type Tabled<TTable> = unknown extends TTable
  ? undefined
  : [TTable] extends [never]
    ? undefined
    : TTable;

/**
 * The `TReturns` a verb records: `never` for a handler `returns()` did not
 * mark. An unmarked inline handler can leave the phantom inferred as
 * `unknown`, and a marked one returning `unknown` says nothing more, so
 * both read as unmarked.
 *
 * @internal
 */
export type Marked<TReturns> = unknown extends TReturns ? never : TReturns;

/**
 * Holds a `returns()` handler to the validator's declared `responses`:
 * nothing (`unknown`) when the validator declares none, the handler is
 * unmarked, or what it returns is allowed ({@link ReturnsAllowedBy}, and
 * each error with a literal status is declared); otherwise a phantom the
 * handler's own does not satisfy, so the call fails to compile on the
 * handler. A handler with its own table is checked by `returns()` itself,
 * and here only for a status both tables declare.
 */
type CheckReturns<TShape, TReturns, TTable> = TShape extends {
  responses: infer M;
}
  ? [TTable] extends [undefined]
    ? [Marked<TReturns>] extends [never]
      ? unknown
      : [Marked<TReturns>] extends [ReturnsAllowedBy<TShape>]
        ? [UndeclaredErrorStatuses<Marked<TReturns>, M>] extends [never]
          ? ReplyProblems<Marked<TReturns>, M>
          : {
              /** The statuses of returned errors the validator's `responses` do not declare; never present at runtime. */
              readonly "returns(): the handler can return an error whose status the validator's responses do not declare": UndeclaredErrorStatuses<
                Marked<TReturns>,
                M
              >;
            }
        : {
            /** What a `returns()` handler may return after this validator; never present at runtime. */
            readonly __returns?: ReturnsAllowedBy<TShape>;
          }
    : [OverlappingStatuses<M, InferResponses<TTable>>] extends [never]
      ? unknown
      : {
          /** The statuses both tables declare; a route takes one table. Never present at runtime. */
          readonly "returns(): the validator's responses and the returns() table both declare": OverlappingStatuses<
            M,
            InferResponses<TTable>
          >;
        }
  : unknown;

/**
 * What a `returns()` handler may return after a validator with shape `S`:
 * anything when `S` declares no `responses`; otherwise a `reply()` for each
 * declared status with what `res.send()` takes for it, a plain value or a
 * `Response` when `200` is declared (its `send()` body: a JSON media type's
 * wire input, a text one's string, a byte one's bytes), plus what sends
 * nothing or goes to the error handlers (`undefined`, `null`, the response
 * object, an `Error`).
 *
 * @internal
 */
export type ReturnsAllowedBy<S> = S extends { responses: infer M }
  ? ReturnForMap<M>
  : unknown;

/**
 * What a verb's handler position takes after a validator, beyond the
 * handler type itself: the `returns()` phantoms, read into `TReturns` and
 * `TTable`, and the check that holds a `returns()` handler to the
 * validator's declared `responses` ({@link ReturnsAllowedBy}), or a
 * `returns()` table to declaring none of the same statuses. `unknown` for a
 * handler `returns()` did not mark.
 *
 * @internal
 */
export type ReturnsChecked<TShape, TReturns, TTable> = {
  /** What a `returns()` handler returns (`returns()`'s phantom); never present at runtime. */
  readonly __returns?: TReturns;
  /** The table `returns(table, handler)` declared (its phantom); never present at runtime. */
  readonly __responses?: TTable;
} & CheckReturns<TShape, TReturns, Tabled<TTable>>;

/**
 * A callback the untyped verb overloads take: any `T`, unless `returns()`
 * marked it with something it returns. A marked handler is typed by the
 * generated overloads, which check it against a validator's `responses`; one
 * they do not take (an error handler, or one after ten or more callbacks)
 * would otherwise reach the untyped overloads unchecked.
 *
 * @internal
 */
export type WithoutReturns<T> = T & {
  /** Absent: `returns()` sets it on what it marks (a phantom). */
  readonly __returns?: undefined;
};

/**
 * The shape a verb overload's validator position defaults to when what sits
 * there is not a validator (a plain middleware, which carries no shape). The
 * handler after it is then typed as the untyped overloads type it, as a
 * `RouterHandler`, as it was when such a call fell through to them; the
 * untyped overloads no longer take it for every call, since they refuse a
 * `returns()`-marked handler, and TypeScript prefers an overload whose
 * parameters a plain function satisfies without an optional property it
 * lacks.
 *
 * @internal
 */
export interface NoValidator {
  /** Never present: a phantom that no real shape has. */
  readonly "@bunnery/common: no validator": true;
}
