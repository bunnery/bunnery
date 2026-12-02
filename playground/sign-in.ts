/**
 * The playground's sign-in page, on better-auth (`auth.ts`), and the
 * `unauthorized` option of the jobs UI (`/jobs`) and the docs viewers (the
 * `docsUi()` viewers at `/playground/api-docs` and `/playground/ws-docs`).
 *
 * The playground is closed by default: the jobs API, the jobs UI and the
 * viewers answer `401` without a better-auth session (`auth.ts`'s
 * authorizers). A page then answers `303` to
 * `/playground/sign-in?returnTo=<that page>`, and an open app's first refused
 * read sends the browser there, carrying the page it was on.
 *
 * `/playground/sign-in` is an email-and-password form: it signs in through
 * better-auth (`auth.api.signInEmail`), which sets its session cookie, and
 * goes back to `returnTo` after checking it is a path on this host, as a real
 * sign-in page must. A wrong password stays on the page with a `401`.
 * `/playground/sign-out` ends the session (`?stay=1` stays on a page saying
 * so). The seeded operators are in the start-up banner.
 */
import type { BunHttpAdapter, BunRequest } from "@kingsleyweb/bun-common";
import type { DocsUiUnauthorizedOptions } from "@kingsleyweb/bun-ui/docs";
import type { PlaygroundAuth } from "./auth";
import { DEFAULT_CLIENT_IP_HEADER } from "@kingsleyweb/bun-auth";
import { OPERATOR_PASSWORD, OPERATORS } from "./auth";

/** The sign-in page's path. */
export const SIGN_IN_PATH = "/playground/sign-in";

/** The sign-out link's path. */
export const SIGN_OUT_PATH = "/playground/sign-out";

/** The `unauthorized` option of `jobsUi()` and both `docsUi()` viewers: to the sign-in page, carrying `returnTo`. */
export const playgroundUnauthorized: DocsUiUnauthorizedOptions = {
  redirectTo: SIGN_IN_PATH,
};

/** A `returnTo` that is safe to send the browser to: a path on this host, else `fallback`. */
function localPath(value: string | null, fallback: string): string {
  return value !== null && value.startsWith("/") && !/^[/\\]{2}/.test(value)
    ? value
    : fallback;
}

/** Escapes text for HTML. */
function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** The `returnTo` of a request's query. */
function returnToOf(req: BunRequest): string | null {
  return new URL(req.originalUrl, "http://playground").searchParams.get(
    "returnTo",
  );
}

/** A string field of a parsed form body, or `""`. */
function field(body: unknown, name: string): string {
  const value =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)[name]
      : undefined;
  return typeof value === "string" ? value : "";
}

/**
 * The request's headers for a call to `auth.api`, with bun-auth's client
 * address set as `mountAuth` sets it for better-auth's own routes, so the
 * session records the client and the limiter counts it.
 */
function apiHeaders(req: BunRequest): Headers {
  const headers = new Headers(req.request.headers);
  headers.set(DEFAULT_CLIENT_IP_HEADER, req.clientAddress);
  return headers;
}

/** The sign-in page: the form, who is signed in now, and the seeded operators. */
function page(options: {
  /** Where signing in goes back to. */
  back: string;
  /** The signed-in user's email, or `null`. */
  current: string | null;
  /** A failed attempt's message. */
  error?: string;
  /** The email to fill the form with again after a failed attempt. */
  email?: string;
}): string {
  const operators = OPERATORS.map(
    (operator) => `<li><code>${operator.email}</code> (${operator.role})</li>`,
  ).join("");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sign in · bun-node playground</title></head>
<body>
  <main>
  <h1>Sign in</h1>
  <p>${options.current === null ? "Not signed in." : `Signed in as <code>${escapeHtml(options.current)}</code>.`}
  Signing in brings you back to <code>${escapeHtml(options.back)}</code>.</p>
  ${options.error === undefined ? "" : `<p role="alert" id="sign-in-error">${escapeHtml(options.error)}</p>`}
  <form method="post" action="${SIGN_IN_PATH}/submit?returnTo=${encodeURIComponent(options.back)}">
    <p><label>Email <input name="email" type="email" autocomplete="username" required placeholder="admin@playground.test" value="${escapeHtml(options.email ?? "")}"></label></p>
    <p><label>Password <input name="password" type="password" autocomplete="current-password" required placeholder="Your password"></label></p>
    <p><button id="sign-in" type="submit">Sign in</button></p>
  </form>
  <p>The seeded operators, password <code>${OPERATOR_PASSWORD}</code>:</p>
  <ul>${operators}</ul>
  <p><a href="${SIGN_OUT_PATH}?stay=1">Sign out</a></p>
  </main>
</body>
</html>`;
}

/** Mounts the sign-in page, its submit and the sign-out link on `app`. */
export function mountSignIn(
  app: BunHttpAdapter,
  uiBasePath: string,
  playgroundAuth: PlaygroundAuth,
): void {
  const { auth } = playgroundAuth;

  /** The signed-in user's email, or `null`. */
  async function currentEmail(req: BunRequest): Promise<string | null> {
    const found = await auth.api.getSession({ headers: req.request.headers });
    return found?.user.email ?? null;
  }

  app
    .get(SIGN_IN_PATH, async (req, res) => {
      const back = localPath(returnToOf(req), uiBasePath);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.send(page({ back, current: await currentEmail(req) }));
    })
    .describe({ hidden: true });
  app
    .post(`${SIGN_IN_PATH}/submit`, async (req, res) => {
      const back = localPath(returnToOf(req), uiBasePath);
      const email = field(req.body, "email");
      const answer = await auth.api.signInEmail({
        body: { email, password: field(req.body, "password") },
        headers: apiHeaders(req),
        asResponse: true,
      });
      res.setHeader("Cache-Control", "no-store");
      if (!answer.ok) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.status(401).send(
          page({
            back,
            current: await currentEmail(req),
            error: "Wrong email or password.",
            email,
          }),
        );
        return;
      }
      // better-auth's session cookie.
      res.setHeader("Set-Cookie", answer.headers.getSetCookie());
      res.redirect(303, back);
    })
    .describe({ hidden: true });
  app
    .get(SIGN_OUT_PATH, async (req, res) => {
      const answer =
        (await currentEmail(req)) === null
          ? undefined
          : await auth.api.signOut({
              headers: apiHeaders(req),
              asResponse: true,
            });
      const cleared = answer?.headers.getSetCookie() ?? [];
      if (cleared.length > 0) {
        res.setHeader("Set-Cookie", cleared);
      }
      const stay = new URL(
        req.originalUrl,
        "http://playground",
      ).searchParams.has("stay");
      if (stay) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.send(
          `<!doctype html><title>Signed out</title><p>Signed out. Go back to the jobs UI's tab and click anything: it sends you to <a href="${SIGN_IN_PATH}">${SIGN_IN_PATH}</a>.</p>`,
        );
        return;
      }
      res.redirect(303, uiBasePath);
    })
    .describe({ hidden: true });
}
