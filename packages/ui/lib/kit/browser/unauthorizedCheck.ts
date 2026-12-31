/**
 * The checks of the `unauthorized` option, with the server function's rules
 * and defaults, for a server function and for a mount. Apart from
 * `./unauthorized.ts`, which every screen's redirect reads: a mount checks
 * its option once, before anything is drawn, so these stay in its entry
 * module rather than in a chunk the screens share. Pure functions, no
 * runtime imports beyond that module's constants.
 */
import type {
  UiUnauthorized,
  UnauthorizedConfigError,
  UnauthorizedOptions,
} from "./unauthorized";
import {
  DEFAULT_RETURN_PARAM,
  DEFAULT_UNAUTHORIZED_STATUSES,
} from "./unauthorized";

/** The refusal of an `unauthorized` that is not an object. */
const NOT_AN_OBJECT = "unauthorized must be an object with a `redirectTo`";

/** Any origin, used to parse a path target as a URL and print it back as a path. */
const PATH_ORIGIN = "http://unauthorized.invalid";

/** A query parameter name `unauthorized.returnParam` may be. */
const RETURN_PARAM = /^[\w.~-]+$/;

/** What a redirect target may not contain anywhere: whitespace, a control character or `\`. */
const UNSAFE_TARGET_CHAR = /[\s\\\p{Cc}]/u;

/** Whether `path` is `base` or lies under it, segment-wise. */
function isWithin(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}

/**
 * Validates `unauthorized.redirectTo`: a path starting with one `/`, or an
 * absolute `http(s)://` URL without credentials. A path is refused when it is
 * the UI's own `basePath` or under it: the UI would answer it, deny it, and
 * redirect again. The comparison resolves `..` as a browser does, and is
 * case-insensitive, because the router matches paths case-insensitively, as
 * Express does (`/JOBS/login` reaches a UI at `/jobs`). It also decodes
 * percent-escapes, which the router does not: stricter than needed, and
 * refusing such a target costs nothing. An absolute URL on the UI's own host
 * is caught by the app instead, which knows its origin. A `basePath` of
 * `null` skips that check (a mount: the browser refuses to follow such a
 * target when it reports, since it knows the page's origin).
 */
function resolveRedirectTarget(
  redirectTo: string,
  basePath: string | null,
  fail: UnauthorizedConfigError,
): string {
  const badTarget = (): Error =>
    fail(
      `unauthorized.redirectTo must be a path starting with "/" or an absolute http: or https: URL`,
      { redirectTo },
    );
  if (typeof redirectTo !== "string" || redirectTo === "") {
    throw badTarget();
  }
  if (UNSAFE_TARGET_CHAR.test(redirectTo)) {
    throw fail(
      `unauthorized.redirectTo may not contain whitespace, control characters or "\\"`,
      { redirectTo },
    );
  }
  if (redirectTo.startsWith("/")) {
    if (redirectTo.startsWith("//")) {
      throw fail(
        `unauthorized.redirectTo may not start with "//": a browser reads it as another host. Write the full https:// URL instead`,
        { redirectTo },
      );
    }
    const { pathname } = new URL(redirectTo, PATH_ORIGIN);
    let decoded = pathname;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      // A malformed escape: compare it as written.
    }
    const path = decoded.replace(/\/+$/, "").toLowerCase();
    if (
      basePath !== null &&
      path !== "" &&
      isWithin(path, basePath.toLowerCase())
    ) {
      throw fail(
        `unauthorized.redirectTo ${redirectTo} is inside the UI's basePath ${basePath}: the UI would deny it again and redirect to itself, a redirect loop. Point it at a page outside ${basePath}`,
        { redirectTo, basePath },
      );
    }
    return redirectTo;
  }
  if (!/^https?:\/\//i.test(redirectTo)) {
    throw badTarget();
  }
  let url: URL;
  try {
    url = new URL(redirectTo);
  } catch {
    throw badTarget();
  }
  if (url.username !== "" || url.password !== "") {
    throw fail("unauthorized.redirectTo may not carry credentials", {
      redirectTo,
    });
  }
  return redirectTo;
}

/**
 * Validates the `unauthorized` option and fills in its defaults; `null` when
 * it is unset (the option is off). Every refusal is thrown as `fail` builds
 * it.
 *
 * @param value The option as the host passed it.
 * @param basePath The UI's normalised `basePath`, for the redirect-loop check; `null` skips it.
 * @param fail Builds the caller's own error.
 */
export function resolveUnauthorized(
  value: UnauthorizedOptions | undefined,
  basePath: string | null,
  fail: UnauthorizedConfigError,
): UiUnauthorized | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail(NOT_AN_OBJECT, { value });
  }
  const option = value;
  const redirectTo = resolveRedirectTarget(option.redirectTo, basePath, fail);

  let returnParam: string | null = DEFAULT_RETURN_PARAM;
  if (option.returnParam === false) {
    returnParam = null;
  } else if (option.returnParam !== undefined) {
    if (
      typeof option.returnParam !== "string" ||
      !RETURN_PARAM.test(option.returnParam)
    ) {
      throw fail(
        `unauthorized.returnParam must be false or a name of letters, digits, "_", ".", "~" and "-"`,
        { returnParam: option.returnParam },
      );
    }
    returnParam = option.returnParam;
  }

  let statuses = DEFAULT_UNAUTHORIZED_STATUSES;
  if (option.statuses !== undefined) {
    const list = option.statuses;
    if (
      !isList(list) ||
      list.length === 0 ||
      !list.every((status) => status === 401 || status === 403)
    ) {
      throw fail(
        "unauthorized.statuses must be a non-empty array of 401 and 403 (leave unauthorized out to switch it off)",
        { statuses: list },
      );
    }
    statuses = Object.freeze([...new Set(list)].sort((a, b) => a - b));
  }
  return Object.freeze({ redirectTo, returnParam, statuses });
}

/**
 * A mount's `unauthorized` (`mountJobsUi`, `mountSecurityUi`, `mountDocsUi`
 * and their embeds): the server function's input shape
 * (`UnauthorizedOptions`), checked by the same rules and given the
 * same defaults, or the resolved {@link UiUnauthorized} a host copies from
 * `ui.config`, whose `returnParam: null` means `false`. `null` or unset is
 * off. A target inside the UI is not refused here: the browser does not
 * follow one when it reports.
 *
 * @param value The option as the host passed it.
 * @param fn The mount function, named in the error (`"mountJobsUi"`).
 * @throws A `TypeError` naming `fn` and the field.
 */
export function resolveMountUnauthorized(
  value: UnauthorizedOptions | UiUnauthorized | null | undefined,
  fn: string,
): UiUnauthorized | null {
  if (value === null || value === undefined) return null;
  const fail: UnauthorizedConfigError = (message) =>
    new TypeError(`${fn}: ${message}`);
  // Only an object can carry the resolved form's `returnParam: null`.
  if (typeof value !== "object" || isList(value)) {
    throw fail(NOT_AN_OBJECT, { value });
  }
  return resolveUnauthorized(asOptions(value), null, fail);
}

/** Whether `value` is an array, its declared type kept (`Array.isArray` would read it as `any[]`). */
function isList<T>(value: T): boolean {
  return Array.isArray(value);
}

/** A mount's `unauthorized` whose `returnParam` is not `null`: the server function's input shape, unchanged. */
function asOptions(
  value: UnauthorizedOptions | UiUnauthorized,
): UnauthorizedOptions {
  const { returnParam } = value;
  return { ...value, returnParam: returnParam === null ? false : returnParam };
}
