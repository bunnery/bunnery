/**
 * The `ignoreCookies` option of `cacheResponse()` and `coalesceRequests()`:
 * cookies the response never depends on (an analytics id, a consent flag),
 * left out wherever the cache reads a request's `Cookie` header. A request
 * carrying only such cookies counts as one carrying none, and a key that
 * varies on the cookie reads the header without them.
 *
 * Checked and compiled once, when the middleware is built: the names go in a
 * `Set`, the patterns are kept. A request is parsed only when the option
 * holds something and the request has a `Cookie`.
 */
import type { BunRequest } from "@bunnery/common";
import { isArray } from "@bunnery/common";

/** Cookie names (exact and case sensitive, as cookies are) or patterns tested against each name. */
export type IgnoredCookies = readonly (string | RegExp)[];

/** Reads a request's `Cookie` header as the cache sees it: `null` when it carries no cookie that counts. */
export type CookieReader = (req: BunRequest) => string | null;

/** What a cookie name may not hold: `=`, `;`, `,` or whitespace (RFC 6265 §4.1.1: a name is a token). */
const NOT_A_NAME = /[\s;=,]/;

/**
 * Checks `option` and compiles it into a reader of the `Cookie` header with
 * the ignored cookies left out; `undefined` when nothing is ignored (the
 * option absent or empty), so the caller reads the header as it is.
 * Throws a `TypeError` naming `where` for a value that is not a list of
 * cookie names and RegExps.
 */
export function cookieReader(
  where: string,
  option: readonly (string | RegExp)[] | undefined,
): CookieReader | undefined {
  if (option === undefined) {
    return undefined;
  }
  if (!isArray(option)) {
    throw new TypeError(
      `${where}: ignoreCookies must be a list of cookie names and RegExps, such as ["_ga", /^_utm/]`,
    );
  }
  const names = new Set<string>();
  const patterns: RegExp[] = [];
  /** The patterns with `g` or `y`, whose `test()` starts where the last one stopped: each is tested from the start. */
  const rewound: RegExp[] = [];
  for (const entry of option) {
    if (typeof entry === "string") {
      if (entry === "" || NOT_A_NAME.test(entry)) {
        throw new TypeError(
          `${where}: ignoreCookies has ${JSON.stringify(entry)}, which is not a cookie name: give the name alone, without "=", ";", "," or spaces (such as "_ga")`,
        );
      }
      names.add(entry);
    } else if (entry instanceof RegExp) {
      (entry.global || entry.sticky ? rewound : patterns).push(entry);
    } else {
      throw new TypeError(
        `${where}: ignoreCookies must hold cookie names (strings) and RegExps only, such as ["_ga", /^_utm/] (got ${entry === null ? "null" : typeof entry})`,
      );
    }
  }
  if (names.size === 0 && patterns.length === 0 && rewound.length === 0) {
    return undefined;
  }
  const ignored = (name: string): boolean => {
    if (names.has(name)) {
      return true;
    }
    for (const pattern of patterns) {
      if (pattern.test(name)) {
        return true;
      }
    }
    for (const pattern of rewound) {
      // So the same name always gets the same answer.
      pattern.lastIndex = 0;
      if (pattern.test(name)) {
        return true;
      }
    }
    return false;
  };
  /** The header without the ignored cookies, its pairs trimmed and joined with `"; "` in the order sent; `""` when none is left. */
  const strip = (header: string): string => {
    let kept = "";
    let start = 0;
    while (start < header.length) {
      let end = header.indexOf(";", start);
      if (end === -1) {
        end = header.length;
      }
      const pair = header.slice(start, end).trim();
      start = end + 1;
      if (pair === "") {
        continue;
      }
      const eq = pair.indexOf("=");
      // A pair without "=" is a value with an empty name (RFC 6265bis §5.6).
      if (ignored(eq === -1 ? "" : pair.slice(0, eq).trim())) {
        continue;
      }
      kept = kept === "" ? pair : `${kept}; ${pair}`;
    }
    return kept;
  };
  // One request reads its header a few times (the cookie rule, the key, the
  // variant), and a pure function of the header: remember the last one.
  let lastHeader: string | undefined;
  let lastKept = "";
  return (req) => {
    const header = req.getHeader("cookie");
    if (header === null) {
      return null;
    }
    if (header !== lastHeader) {
      lastKept = strip(header);
      lastHeader = header;
    }
    return lastKept === "" ? null : lastKept;
  };
}
