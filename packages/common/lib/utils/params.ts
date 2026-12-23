import type { ParamsDictionary } from "../types/routeParams";

/**
 * The keys of a match's wildcard arrays, set on the cached params object as a
 * hidden property (so a spread does not copy it) when the match has any.
 *
 * @internal
 */
export const WILDCARD_KEYS: unique symbol = Symbol("bunnery.wildcardKeys");

/**
 * The params of every cached match that captured nothing, shared and frozen,
 * so a route without params costs its cache entry no object of its own and
 * {@link copyParams} a literal `{}` rather than a spread.
 *
 * @internal
 */
export const NO_PARAMS: ParamsDictionary = Object.freeze({});

/** Cached match params, with the wildcard keys {@link markWildcards} set. */
type MarkedParams = ParamsDictionary & {
  readonly [WILDCARD_KEYS]?: readonly string[];
};

/**
 * Records which of `params`' keys hold a wildcard's array, so
 * {@link copyParams} copies those arrays without looking at every key. Call
 * before freezing; a match with no wildcard is left alone.
 *
 * @internal
 */
export function markWildcards(
  params: Record<string, string | string[]>,
  keys: readonly string[],
): void {
  Object.defineProperty(params, WILDCARD_KEYS, { value: Object.freeze(keys) });
}

/**
 * The request's own copy of a match's params, each wildcard's array copied
 * too. The router caches a match with its pipeline and reuses it for every
 * request with the same signature, so binding the cached object itself
 * would let one request's in-place write (`req.params.tenant = …`) reach the
 * next request to that path. Express gives each request a fresh object, and
 * so does this: the copy and its arrays are writable, while the cached ones
 * stay frozen.
 *
 * @internal
 */
export function copyParams(matched: ParamsDictionary): ParamsDictionary {
  if (matched === NO_PARAMS) {
    return {};
  }
  const params: ParamsDictionary = { ...matched };
  const wildcards = (matched as MarkedParams)[WILDCARD_KEYS];
  if (wildcards !== undefined) {
    const record = params as Record<string, string | string[]>;
    for (const key of wildcards) {
      const value = record[key];
      if (Array.isArray(value)) {
        record[key] = [...value];
      }
    }
  }
  return params;
}
