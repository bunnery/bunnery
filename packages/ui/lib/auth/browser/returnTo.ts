/**
 * `safeReturnTo(value, options)`: where a sign-in page may send the browser
 * next. Every page runs it before any navigation and before handing a target
 * to better-auth, which checks the target again against its
 * `trustedOrigins`. Pure and browser-safe: no import, nothing done at load.
 */

/** The longest target kept, in characters. */
const MAX_LENGTH = 2048;

/** A character that never belongs in a target: a control character or a backslash. */
const UNSAFE = /[\p{Cc}\\]/u;

/** The pages a target may not be, since going there would come straight back. */
const LOOP_PAGES = ["/sign-in", "/sign-up", "/sign-out", "/two-factor"];

/** Options for {@link safeReturnTo}. */
export interface SafeReturnToOptions {
  /** The page's own origin (`location.origin`): a path is resolved against it. */
  readonly origin: string;
  /** The sign-in pages' base path (`/auth`): their own sign-in, sign-up, sign-out and two-factor pages are refused, as a loop. */
  readonly basePath: string;
  /** The absolute origins a target may name besides `origin` (`https://admin.example.com`). Default none. */
  readonly returnOrigins?: readonly string[];
  /** What to answer for a target refused or absent: the `afterSignIn` page. */
  readonly fallback: string;
}

/** `path` without its trailing slashes, lower-cased, for comparing pages. */
function pageOf(path: string): string {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // A malformed escape: compare it as written.
  }
  return decoded.replace(/\/+$/, "").toLowerCase();
}

/**
 * The target `value` names, when it is safe to go to, else `fallback`:
 *
 * 1. a string of at most 2,048 characters, with no control character, no
 *    backslash and no space at either end;
 * 2. a path starting with exactly one `/`, still on `origin` once resolved;
 *    or an absolute `http:` or `https:` URL, with no user name or password,
 *    whose origin is `origin` or one of `returnOrigins`;
 * 3. not one of the sign-in pages' own sign-in, sign-up, sign-out or
 *    two-factor pages.
 *
 * A path is answered as a path (`/settings?tab=2`), an absolute URL as
 * written.
 */
function readReturnTo(value: unknown, options: SafeReturnToOptions): string {
  const { fallback } = options;
  if (typeof value !== "string" || value === "") return fallback;
  if (value.length > MAX_LENGTH || UNSAFE.test(value)) return fallback;
  if (value.trim() !== value) return fallback;
  let page: URL;
  try {
    page = new URL(options.origin);
  } catch {
    return fallback;
  }
  let target: URL;
  let path: boolean;
  if (value.startsWith("/")) {
    if (value.startsWith("//")) return fallback;
    try {
      target = new URL(value, page.origin);
    } catch {
      return fallback;
    }
    if (target.origin !== page.origin) return fallback;
    path = true;
  } else {
    if (!/^https?:\/\//i.test(value)) return fallback;
    try {
      target = new URL(value);
    } catch {
      return fallback;
    }
    if (target.username !== "" || target.password !== "") return fallback;
    const allowed =
      target.origin === page.origin ||
      (options.returnOrigins ?? []).some((origin) => {
        try {
          return new URL(origin).origin === target.origin;
        } catch {
          return false;
        }
      });
    if (!allowed) return fallback;
    path = false;
  }
  if (target.origin === page.origin) {
    const base = pageOf(options.basePath);
    const at = pageOf(target.pathname);
    if (LOOP_PAGES.some((loop) => at === `${base}${loop}`)) return fallback;
  }
  return path ? `${target.pathname}${target.search}${target.hash}` : value;
}

// Published as `safeReturnTo`: a reader of any value (a URL's parameter, a
// stored setting), which it narrows to a target or the fallback.
export { readReturnTo as safeReturnTo };
