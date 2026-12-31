/**
 * The round trip of `returns(table, handler)` tables: the map the generator
 * writes from the OpenAPI document of the `returns()` fixture registry
 * (`fixtures/returns.gen.ts`) against the map @bunnery/common's `RoutesOf`
 * infers from the same registry. A table is a route's declared responses,
 * so both sides read the same schemas: the statuses agree everywhere, and
 * each status's body as a client receives it agrees too, and so do the
 * declared response headers (`responseHeaders`).
 *
 * Pinned differences, each on purpose:
 *
 * - **A table-less `returns()`** has its statuses in its types alone; a
 *   document cannot see a type, so the generated map has the placeholder
 *   `{ 200: unknown }` where `RoutesOf` has `{ 200: Item; 404: NotFound }`.
 *
 * Each `@ts-expect-error` is a negative control. Checked by `bun run check`.
 */
import type { RoutesOf } from "@bunnery/common";
import type { JsonValue } from "@bunnery/contract";
import type { Result } from "../../lib/index";
import type { items } from "./fixtures/returns";
import type { manifest, Routes as Generated } from "./fixtures/returns.gen";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;
type Expect<T extends true> = T;
/** Each assignable to the other. */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Inferred = RoutesOf<typeof items>;
type Key = keyof Generated & keyof Inferred;

/** What a sender writes, generated. */
type GenSend<K extends Key> = Pick<
  Generated[K],
  "params" | "query" | "headers" | "body"
>;
/** What a sender writes, inferred. */
type InfSend<K extends Key> = Inferred[K]["send"];
/** Status `S`'s body as a call to entry `E` returns it: its `data`, or its `error`. */
type Received<E, S> =
  Extract<Result<E>, { status: S }> extends infer M
    ? M extends { ok: true; data: infer D }
      ? D
      : M extends { error: infer X }
        ? X
        : never
    : never;
/** What a receiver gets per status, generated, as the client reads it. */
type GenReceive<K extends Key> = {
  [S in keyof Generated[K]["responses"]]: Received<Generated[K], S>;
};
/** What a receiver gets per status, inferred, as the client reads it. */
type InfReceive<K extends Key> = {
  -readonly [S in keyof Inferred[K]["receive"]]: Received<Inferred[K], S>;
};

/** The routes whose statuses only their types know. */
type Untabled = "GET /r/untabled/:id";
type Tabled = Exclude<Key, Untabled>;

// The same routes, keyed the same.
type _keys = Expect<Equal<keyof Generated, keyof Inferred>>;

// Every route's sender view agrees.
type SendParity = { [K in Key]: Mutual<GenSend<K>, InfSend<K>> };
type _send = Expect<Equal<SendParity[Key], true>>;

// Every table's statuses are the same on both sides.
type StatusParity = {
  [K in Tabled]: Equal<keyof GenReceive<K>, keyof InfReceive<K>>;
};
type _statuses = Expect<Equal<StatusParity[Tabled], true>>;

// And every status's body, as the client receives it.
type ReceiveParity = {
  [K in Tabled]: Mutual<GenReceive<K>, InfReceive<K>>;
};
type _receive = Expect<Equal<ReceiveParity[Tabled], true>>;

// Spelled out, one per kind of table.
type _several = Expect<
  Equal<
    GenReceive<"GET /r/items/:id">,
    {
      200: { id: string; name: string; tags: string[] };
      404: { code: "NOT_FOUND" };
      410: undefined;
    }
  >
>;
type _shorthand = Expect<Equal<keyof GenReceive<"GET /r/first">, 200>>;
type _created = Expect<Equal<keyof InfReceive<"POST /r/items">, 201 | 409>>;
type _media = Expect<
  Mutual<
    InfReceive<"GET /r/report">[200],
    { id: string; name: string; tags: string[] } | string
  >
>;
type _text = Expect<Equal<GenReceive<"GET /r/greeting">[200], string>>;
type _stream = Expect<
  Mutual<InfReceive<"GET /r/feed">[200], AsyncIterable<{ id: string }>>
>;
type _download = Expect<Equal<InfReceive<"GET /r/invoice">[200], Blob>>;
type _variants = Expect<
  Mutual<
    InfReceive<"GET /r/view">[200],
    { id: string; secret: string } | { id: string }
  >
>;
type _joined = Expect<Equal<keyof GenReceive<"GET /r/joined">, 200 | 400>>;
type _manifest = Expect<
  Equal<
    (typeof manifest)["GET /r/items/:id"]["statuses"],
    readonly [200, 404, 410]
  >
>;

// Pinned: a table-less returns() route's statuses are its types' alone.
type _untabledGenerated = Expect<
  Equal<Generated[Untabled]["responses"], { 200: JsonValue | undefined }>
>;
type _untabledInferred = Expect<Mutual<keyof InfReceive<Untabled>, 200 | 404>>;

// The declared response headers agree, and only routes that declare some
// have them.
/** An entry's `responseHeaders`, `never` when it has none. */
type HeadersAt<M, K> = K extends keyof M
  ? M[K] extends { responseHeaders: infer H }
    ? H
    : never
  : never;
type HeaderParity = {
  [K in Key]: Mutual<HeadersAt<Generated, K>, HeadersAt<Inferred, K>>;
};
type _headerParity = Expect<Equal<HeaderParity[Key], true>>;
type _headers = Expect<
  Equal<
    Inferred["POST /r/items"]["responseHeaders"],
    { 201: { location: string } }
  >
>;
type _noHeaders = Expect<
  Equal<"responseHeaders" extends keyof Inferred["GET /r/first"] ? 1 : 0, 0>
>;

// The media types agree: only a route whose status declares several has
// `responseMedia`, and a call's `accept` narrows both maps' body alike.
/** An entry's `responseMedia`, `never` when it has none. */
type MediaAt<M, K> = K extends keyof M
  ? M[K] extends { responseMedia: object }
    ? keyof M[K]["responseMedia"]
    : never
  : never;
type MediaParity = {
  [K in Key]: Mutual<MediaAt<Generated, K>, MediaAt<Inferred, K>>;
};
type _mediaParity = Expect<Equal<MediaParity[Key], true>>;
/** The 200's body under `accept: A`. */
type Accepted<E, A extends string> =
  Extract<
    Result<E, "throw", undefined, undefined, A>,
    { status: 200 }
  > extends {
    data: infer D;
  }
    ? D
    : never;
type _csvGenerated = Expect<
  Equal<Accepted<Generated["GET /r/report"], "text/csv">, string>
>;
type _csvInferred = Expect<
  Equal<Accepted<Inferred["GET /r/report"], "text/csv">, string>
>;
type _jsonAccepted = Expect<
  Mutual<
    Accepted<Generated["GET /r/report"], "application/json">,
    Accepted<Inferred["GET /r/report"], "application/json">
  >
>;
type _jsonShape = Expect<
  Mutual<
    Accepted<Inferred["GET /r/report"], "application/json">,
    { id: string; name: string; tags: string[] }
  >
>;
type _noMedia = Expect<
  Equal<"responseMedia" extends keyof Inferred["GET /r/first"] ? 1 : 0, 0>
>;

// Negative controls: the comparisons can fail.
type CsvAsJson = Equal<
  Accepted<Inferred["GET /r/report"], "application/json">,
  string
>;
// @ts-expect-error -- `accept` narrows to that media type's body alone
type _csvAsJson = Expect<CsvAsJson>;
type Crossed = Mutual<
  GenReceive<"GET /r/items/:id">,
  InfReceive<"GET /r/invoice">
>;
// @ts-expect-error -- two routes' tables differ
type _crossed = Expect<Crossed>;
type UntabledParity = Equal<
  keyof GenReceive<Untabled>,
  keyof InfReceive<Untabled>
>;
// @ts-expect-error -- a table-less route's statuses differ, as pinned above
type _untabledParity = Expect<UntabledParity>;
type MediaAsJson = Mutual<
  InfReceive<"GET /r/report">[200],
  { id: string; name: string; tags: string[] }
>;
// @ts-expect-error -- the text/csv body is part of the 200
type _mediaAsJson = Expect<MediaAsJson>;
type HeadersCrossed = Mutual<
  HeadersAt<Generated, "POST /r/items">,
  { 201: { location: string; etag: string } }
>;
// @ts-expect-error -- a header the route does not declare
type _headersCrossed = Expect<HeadersCrossed>;
