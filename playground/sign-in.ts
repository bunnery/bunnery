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
 * `/playground/sign-in` is an email-and-password form, then a TOTP code: it
 * signs in through better-auth (`auth.api.signInEmail`; the seeded operators
 * have two-factor on, so that answers `twoFactorRedirect` and sets
 * better-auth's two-factor cookie), then `auth.api.verifyTOTP`, which makes
 * the session and sets its cookie. It goes back to `returnTo` after checking
 * it is a path on this host, as a real sign-in page must. A wrong password
 * or code stays on the page with a `401`.
 *
 * The security UI's step-up is not this page: the UI serves its own
 * (`/security/step-up`) over bun-auth's `stepUpHandler` (`security.ts`).
 * `/playground/sign-out` ends the session (`?stay=1` stays on a
 * page saying so). The seeded operators are in the start-up banner, with
 * their `otpauth://` URIs.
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

/** The query that carries `back` to the next form. */
function carry(back: string): string {
  return `returnTo=${encodeURIComponent(back)}`;
}

/** The cookies a better-auth answer set, for the browser. */
function cookiesOf(answer: Response): string[] {
  return answer.headers.getSetCookie();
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

/** The sign-in page: the password form or the TOTP form, who is signed in now, and the seeded operators. */
function page(options: {
  /** Where signing in goes back to. */
  back: string;
  /** The signed-in user's email, or `null`. */
  current: string | null;
  /** Which form: the password (default) or the TOTP code. */
  stage?: "password" | "totp";
  /** A failed attempt's message. */
  error?: string;
  /** The email to fill the form with again after a failed attempt. */
  email?: string;
}): string {
  const operators = OPERATORS.map(
    (operator) => `<li><code>${operator.email}</code> (${operator.role})</li>`,
  ).join("");
  const query = carry(options.back);
  const form =
    options.stage === "totp"
      ? `<form method="post" action="${SIGN_IN_PATH}/totp?${query}">
    <p><label>Code from your authenticator app <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required placeholder="123456"></label></p>
    <p><button id="verify-code" type="submit">Verify</button></p>
  </form>`
      : `<form method="post" action="${SIGN_IN_PATH}/submit?${query}">
    <p><label>Email <input name="email" type="email" autocomplete="username" required placeholder="admin@playground.test" value="${escapeHtml(options.email ?? "")}"></label></p>
    <p><label>Password <input name="password" type="password" autocomplete="current-password" required placeholder="Your password"></label></p>
    <p><button id="sign-in" type="submit">Sign in</button></p>
  </form>`;
  const purpose = `Signing in brings you back to <code>${escapeHtml(options.back)}</code>.`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Sign in · bun-node playground</title></head>
<body>
  <main>
  <h1>Sign in</h1>
  <p>${options.current === null ? "Not signed in." : `Signed in as <code>${escapeHtml(options.current)}</code>.`}
  ${purpose}</p>
  ${options.error === undefined ? "" : `<p role="alert" id="sign-in-error">${escapeHtml(options.error)}</p>`}
  ${form}
  <p>The seeded operators, password <code>${OPERATOR_PASSWORD}</code>, and a TOTP code from the <code>otpauth://</code> URI the playground's banner prints for each:</p>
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
      const current = await currentEmail(req);
      res.setHeader("Cache-Control", "no-store");
      const answer = await auth.api.signInEmail({
        body: { email, password: field(req.body, "password") },
        headers: apiHeaders(req),
        asResponse: true,
      });
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (!answer.ok) {
        res.status(401).send(
          page({
            back,
            current,
            error: "Wrong email or password.",
            email,
          }),
        );
        return;
      }
      // With two-factor on, better-auth sets its two-factor cookie (not a
      // session yet), expires the session cookie and asks for the code;
      // otherwise this is the session.
      const body = (await answer.json()) as { twoFactorRedirect?: boolean };
      res.setHeader("Set-Cookie", cookiesOf(answer));
      if (body.twoFactorRedirect === true) {
        res.send(page({ back, current, stage: "totp" }));
        return;
      }
      res.redirect(303, back);
    })
    .describe({ hidden: true });
  app
    .post(`${SIGN_IN_PATH}/totp`, async (req, res) => {
      const back = localPath(returnToOf(req), uiBasePath);
      const answer = await auth.api.verifyTOTP({
        body: { code: field(req.body, "code") },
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
            stage: "totp",
            error: "Wrong or expired code.",
          }),
        );
        return;
      }
      // better-auth's new session cookie.
      res.setHeader("Set-Cookie", cookiesOf(answer));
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
