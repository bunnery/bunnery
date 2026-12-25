/**
 * The server half of the `unauthorized` option, shared by `docsUi()`,
 * `jobsUi()` and `securityUi()`: telling a page navigation from any other
 * request, and answering the shell's `303`. Validating it is the browser
 * half's `resolveUnauthorized`, re-exported here. The browser half is
 * `app/kit/unauthorized.ts` (`./docs/embed/unauthorized`); what both need is
 * `lib/kit/browser/unauthorized.ts`.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { UiUnauthorized } from "./browser/unauthorized";
import { unauthorizedRedirectUrl } from "./browser/unauthorized";

// Checking the option is pure, so it lives in the browser half, where a
// mount resolves the same input with the same defaults; re-exported here
// unchanged for the server functions.
export type { UnauthorizedConfigError } from "./browser/unauthorized";
export { resolveUnauthorized } from "./browser/unauthorizedCheck";

/**
 * Whether a request is a browser navigation, the only kind a redirect helps:
 * `Sec-Fetch-Mode: navigate` when the browser sends the header (every
 * current one does), else an `Accept` naming `text/html`. A script's
 * `fetch`, `curl` (whose `Accept` is the any-type wildcard) and a health
 * probe are not, and keep the problem.
 */
export function isNavigation(req: BunRequest): boolean {
  const mode = req.get("sec-fetch-mode");
  if (typeof mode === "string" && mode !== "") {
    return mode.toLowerCase() === "navigate";
  }
  return (req.get("accept") ?? "").toLowerCase().includes("text/html");
}

/**
 * Whether a denial with `status` should be answered with the redirect: the
 * option is on, the route is a page of the shell (not a bundle file, not a
 * document the viewer fetches), the status is listed, and the request is a
 * navigation.
 */
export function redirectsDenial(
  redirect: UiUnauthorized | null,
  shell: boolean,
  status: number,
  req: BunRequest,
): redirect is UiUnauthorized {
  return (
    redirect !== null &&
    shell &&
    (redirect.statuses as readonly number[]).includes(status) &&
    isNavigation(req)
  );
}

/** Answers `303 See Other` to the sign-in target, carrying the request's own path and query back. */
export function sendUnauthorizedRedirect(
  req: BunRequest,
  res: BunResponse,
  redirect: UiUnauthorized,
): void {
  res.status(303);
  res.setHeader("Location", unauthorizedRedirectUrl(redirect, req.originalUrl));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  void res.end();
}
