/**
 * `authUiLinks({ basePath, origin })`: the addresses of the sign-in pages,
 * for e-mails, better-auth's options and the other UIs. Pure: usable before
 * the better-auth instance exists. Browser-safe: no import, nothing done at
 * load.
 */
import { normalizeMountPath } from "../../kit/browser/mountPath";

/** Options for {@link authUiLinks}. */
export interface AuthUiLinksOptions {
  /** Where the sign-in pages are mounted. Default `"/auth"`. */
  readonly basePath?: string;
  /**
   * The app's origin (`https://app.example.com`), for absolute links, which
   * an e-mail needs. Without it the links are paths.
   */
  readonly origin?: string;
  /** The query parameter that carries where to go after signing in. Default `"returnTo"`. */
  readonly returnParam?: string;
}

/** The sign-in pages' addresses. */
export interface AuthUiLinks {
  /** The sign-in page, carrying `returnTo` when given (`/auth/sign-in?returnTo=%2Fbilling`). */
  readonly signIn: (returnTo?: string) => string;
  /** The page that accepts the organisation invitation `id`, for the invitation e-mail. */
  readonly invitation: (id: string) => string;
  /** The page that explains a failure, for better-auth's `onAPIError.errorURL`. */
  readonly error: string;
  /** The page that asks a signed-in person to confirm it's them. */
  readonly confirm: string;
  /** The account page. */
  readonly account: string;
}

/** The default mount path of the sign-in pages. */
export const DEFAULT_AUTH_BASE_PATH = "/auth";

/** A query parameter name: letters, digits, `_`, `.`, `~` and `-`. */
const PARAM = /^[\w.~-]+$/;

/** A refusal, as a `TypeError`: these links are built in the browser too, with no package. */
const fail = (message: string): Error => new TypeError(message);

/**
 * The sign-in pages' addresses under `basePath` (paths, or absolute links
 * with `origin`).
 *
 * ```ts
 * const links = authUiLinks({ basePath: "/auth", origin: "https://app.example.com" });
 * links.signIn("/billing"); // "https://app.example.com/auth/sign-in?returnTo=%2Fbilling"
 * links.error;              // "https://app.example.com/auth/error"
 * ```
 *
 * @throws TypeError for a `basePath` that is not an absolute path of plain
 * segments, an `origin` that is not an `http(s)` origin, or a `returnParam`
 * with other characters.
 */
export function authUiLinks(options: AuthUiLinksOptions = {}): AuthUiLinks {
  const basePath = normalizeMountPath(
    options.basePath ?? DEFAULT_AUTH_BASE_PATH,
    "authUiLinks(): basePath",
    "sign-in pages",
    (message) => fail(message),
  );
  let prefix = "";
  if (options.origin !== undefined) {
    let url: URL | undefined;
    try {
      url = new URL(options.origin);
    } catch {
      url = undefined;
    }
    if (
      url === undefined ||
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username !== "" ||
      url.password !== "" ||
      url.origin !== options.origin.replace(/\/+$/, "")
    ) {
      throw fail(
        "authUiLinks(): origin must be an http(s) origin with no path, like https://app.example.com",
      );
    }
    prefix = url.origin;
  }
  const returnParam = options.returnParam ?? "returnTo";
  if (typeof returnParam !== "string" || !PARAM.test(returnParam)) {
    throw fail(
      'authUiLinks(): returnParam must be letters, digits, "_", ".", "~" and "-"',
    );
  }
  const at = (path: string): string => `${prefix}${basePath}${path}`;
  return Object.freeze({
    signIn: (returnTo?: string) =>
      returnTo === undefined || returnTo === ""
        ? at("/sign-in")
        : `${at("/sign-in")}?${encodeURIComponent(returnParam)}=${encodeURIComponent(returnTo)}`,
    invitation: (id: string) =>
      at(`/accept-invitation/${encodeURIComponent(id)}`),
    error: at("/error"),
    confirm: at("/confirm"),
    account: at("/account"),
  });
}
