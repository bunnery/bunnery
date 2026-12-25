/**
 * `@Idempotent()`: marks a route whose duplicates `BunIdempotencyInterceptor`
 * answers from the first response, under @bunnery/cache's `idempotency()`.
 */
import type { IdempotencyOptions } from "@bunnery/cache/http";
import type { CustomDecorator } from "@nestjs/common";
import { SetMetadata } from "@nestjs/common";

/** `@Idempotent()`'s metadata key. */
export const IDEMPOTENT_METADATA = "@bunnery/nest/cache:idempotent";

/** What `@Idempotent()` records: `idempotency()`'s options, and which cache. */
export type IdempotentMetadata = IdempotencyOptions & {
  /** The cache, by the `name` given to `BunCacheModule.forRoot`; the default (unnamed) cache when omitted. */
  readonly cache?: string;
};

/**
 * Makes a route idempotent by key: a request carrying an `Idempotency-Key`
 * runs once, and a retry with the same key gets the first response back
 * (`Idempotent-Replayed: true`) instead of running the handler again.
 * `BunIdempotencyInterceptor` does the work, after Nest's guards, so `scope`
 * can read what a guard put on the request.
 *
 * The options are @bunnery/cache's `idempotency()` options, plus `cache`,
 * the name of a cache registered with `BunCacheModule.forRoot` (the default
 * cache when omitted). `scope` is required: a function of the request
 * answering whose keys these are (a user or account id; `undefined` answers
 * 401), or `"global"`. On a handler or a controller; the handler's wins.
 *
 * ```ts
 * @Post("payments")
 * @Idempotent({ scope: (req) => (req as AuthedRequest).user.id, required: true })
 * @UseInterceptors(BunIdempotencyInterceptor)
 * create(@Body() dto: CreatePaymentDto) { … }
 * ```
 *
 * @throws {TypeError} without options, or without a `scope`; the other
 *   options are checked by `idempotency()` on the route's first request.
 */
export function Idempotent(
  options: IdempotentMetadata,
): CustomDecorator<string> {
  if (typeof options !== "object" || options === null) {
    throw new TypeError(
      '@Idempotent(): options are required, with a scope: (req) => the caller\'s id, or "global"',
    );
  }
  if (typeof options.scope !== "function" && options.scope !== "global") {
    throw new TypeError(
      '@Idempotent(): scope is required: a function answering whose keys these are (a user or account id), or "global" to share one key space between every caller',
    );
  }
  if (
    options.cache !== undefined &&
    (typeof options.cache !== "string" || options.cache === "")
  ) {
    throw new TypeError(
      "@Idempotent(): `cache` must be a cache's non-empty name, or omitted for the default cache",
    );
  }
  return SetMetadata(IDEMPOTENT_METADATA, Object.freeze({ ...options }));
}
