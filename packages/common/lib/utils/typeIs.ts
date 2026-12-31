/**
 * Media type matching on `Content-Type`, answering as `type-is` 2.1 does,
 * without `type-is`, `content-type`, `media-typer` or `mime-types`.
 *
 * The same steps, with two fast paths that change no answer: the media type
 * of a `Content-Type` value is cut and validated once per distinct value
 * (a bounded cache: requests carry few distinct values), and each expected
 * type (`"json"`, `"+json"`, `"text/*"`) is normalised once, its shorthand
 * looked up in the package's one mime table. One intended difference:
 * type-is throws a `TypeError` for a value whose media type is empty
 * (`"; charset=utf-8"`, `" "`); this answers `false`, as for any other
 * invalid value.
 */
import { mimeTypeOf } from "./mimeTable";

/** Entries a cache holds before it is cleared and starts again. */
const CACHE_LIMIT = 256;
/** The longest value a cache keeps; longer ones are cut per call. */
const CACHED_VALUE_LENGTH = 256;

/** `media-typer`'s test of a `type/subtype`, on a lower-cased value. */
const MEDIA_TYPE =
  /^ *[A-Z0-9][\w!#$&^-]{0,126}\/[A-Z0-9][\w!#$&^.+-]{0,126} *$/i;

/** A `Content-Type` value's media type, `null` when invalid. */
const valueCache = new Map<string, string | null>();
/** An expected type, normalised (`false`: never matches). */
const normalizedCache = new Map<string, string | false>();

/** `content-type`'s `parse(value, { parameters: false }).type`: up to `;`, trimmed of spaces and tabs, lower-cased. */
function cutMediaType(value: string): string | null {
  let start = 0;
  let end = value.indexOf(";");
  if (end === -1) {
    end = value.length;
  }
  while (
    start < end &&
    (value.charCodeAt(start) === 32 || value.charCodeAt(start) === 9)
  ) {
    start++;
  }
  while (
    end > start &&
    (value.charCodeAt(end - 1) === 32 || value.charCodeAt(end - 1) === 9)
  ) {
    end--;
  }
  const type = value.slice(start, end).toLowerCase();
  return type.length > 0 && MEDIA_TYPE.test(type) ? type : null;
}

/** The media type of a `Content-Type` value, lower case without parameters; `null` for none or an invalid one. */
export function mediaTypeOf<T>(value: T): string | null {
  if (!value || typeof value !== "string") {
    return null;
  }
  const hit = valueCache.get(value);
  if (hit !== undefined) {
    return hit;
  }
  const type = cutMediaType(value);
  if (value.length <= CACHED_VALUE_LENGTH) {
    if (valueCache.size >= CACHE_LIMIT) {
      valueCache.clear();
    }
    valueCache.set(value, type);
  }
  return type;
}

/**
 * type-is's `normalize(type)`: `urlencoded` and `multipart` to their media
 * types, `+json` to `*\/*+json`, an extension (`json`) to its media type,
 * a media type as it is; `false` for an unknown name or a non-string.
 */
export function normalizeType<T>(type: T): string | false {
  if (typeof type !== "string") {
    return false;
  }
  switch (type) {
    case "urlencoded": {
      return "application/x-www-form-urlencoded";
    }
    case "multipart": {
      return "multipart/*";
    }
  }
  if (type[0] === "+") {
    return `*/*${type}`;
  }
  return type.includes("/") ? type : (mimeTypeOf(type) ?? false);
}

/** {@link normalizeType}, kept per expected type. */
function normalizedOf(type: string): string | false {
  const hit = normalizedCache.get(type);
  if (hit !== undefined) {
    return hit;
  }
  const normalized = normalizeType(type);
  if (type.length <= CACHED_VALUE_LENGTH) {
    if (normalizedCache.size >= CACHE_LIMIT) {
      normalizedCache.clear();
    }
    normalizedCache.set(type, normalized);
  }
  return normalized;
}

/**
 * type-is's `match(expected, actual)`: whether media type `actual` matches
 * `expected`, with `*` for a type or subtype and `*+suffix` for a suffix.
 */
export function matchMediaType(
  expected: false | string,
  actual: string,
): boolean {
  if (expected === false) {
    return false;
  }
  const actualParts = actual.split("/");
  const expectedParts = expected.split("/");
  if (actualParts.length !== 2 || expectedParts.length !== 2) {
    return false;
  }
  if (expectedParts[0] !== "*" && expectedParts[0] !== actualParts[0]) {
    return false;
  }
  const expectedSub = expectedParts[1];
  const actualSub = actualParts[1];
  if (expectedSub.startsWith("*+")) {
    return (
      expectedSub.length <= actualSub.length + 1 &&
      expectedSub.slice(1) === actualSub.slice(1 - expectedSub.length)
    );
  }
  return expectedSub === "*" || expectedSub === actualSub;
}

/**
 * type-is's `is(value, types)`: the first of `types` the media type of
 * `value` matches — the type as given, or the value's own media type for a
 * wildcard or `+suffix` — else `false`. With no types, the value's media
 * type; `false` for no value or an invalid one.
 */
export function typeIsValue<V, T>(
  value: V,
  types: readonly T[],
): string | false {
  const actual = mediaTypeOf(value);
  if (actual === null) {
    return false;
  }
  if (types.length === 0) {
    return actual;
  }
  for (let i = 0; i < types.length; i++) {
    const type = types[i];
    if (typeof type !== "string") {
      continue;
    }
    if (matchMediaType(normalizedOf(type), actual)) {
      return type[0] === "+" || type.includes("*") ? actual : type;
    }
  }
  return false;
}

/**
 * The types of a type-is call after its first argument, as type-is reads
 * them: a second argument that is an array is the list, otherwise each
 * argument is a type; a falsy second argument means none.
 */
export function typesOf<T>(
  args: readonly (T | readonly T[])[],
): readonly (T | readonly T[])[] {
  const first = args[0];
  if (!first) {
    return [];
  }
  return isList(first) ? first : args;
}

/** Whether a type-is argument is a list of types rather than one. */
function isList<T>(value: T | readonly T[]): value is readonly T[] {
  return Array.isArray(value);
}

/**
 * The types of type-is's request form, `typeIs(request, ...)`: two or more
 * arguments are the list as they are; one is read as {@link typesOf} reads it.
 */
export function requestTypesOf<T>(
  args: readonly (T | readonly T[])[],
): readonly (T | readonly T[])[] {
  return args.length > 1 ? args : typesOf(args);
}
