/**
 * @bunnery/cache on @bunnery/sql (PR-D0c): the options @bunnery/cache hands every @bunnery/sql
 * function that can refuse an argument, so a refusal is still the
 * `TypeError` @bunnery/cache has always thrown, message for message. @bunnery/cache has no config error: a malformed
 * connection or table name is a programmer's mistake.
 *
 * One frozen object: @bunnery/sql caches its dialects per error maker, so every
 * @bunnery/cache driver shares one set.
 */
import type { SqlErrorOptions } from "@bunnery/sql";

/** @bunnery/cache's `TypeError`, as @bunnery/sql's error maker. */
export const CACHE_SQL: SqlErrorOptions = Object.freeze({
  configError: (message: string) => new TypeError(message),
});
