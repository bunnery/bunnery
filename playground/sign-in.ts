/**
 * The playground's sign-in pages: @bunnery/ui's `authUi()` over the
 * playground's better-auth (`auth.ts`), and the `unauthorized` option of
 * the jobs UI (`/jobs`), the docs viewers (`/playground/api-docs`,
 * `/playground/ws-docs`) and the security demo.
 *
 * The playground is closed by default: the jobs API, the jobs UI and the
 * viewers answer `401` without a better-auth session (`auth.ts`'s
 * authorizers). A page then answers `303` to
 * `/auth/sign-in?returnTo=<that page>`, and an open app's first refused read
 * sends the browser there, carrying the page it was on.
 *
 * `/auth/sign-in` is the e-mail and password, then, since the seeded
 * operators have two-factor on, `/auth/two-factor` asks for the TOTP code
 * from the operator's `otpauth://` URI. The pages call better-auth's own
 * routes, and go back to `returnTo` once they have checked it. Sign-up is
 * hidden: an account made there would have no role. `/auth/sign-out` ends
 * the session, then shows the sign-in page.
 *
 * The security UI's step-up is not these pages: the UI serves its own
 * (`/security/step-up`) over @bunnery/auth's `stepUpHandler` (`security.ts`).
 * The seeded operators are in the start-up banner, with their `otpauth://`
 * URIs, and the admin's address and the password are the fields' examples.
 */
import type { BunHttpAdapter } from "@bunnery/common";
import type { DocsUiUnauthorizedOptions } from "@bunnery/ui/docs";
import type { AuthUi } from "@bunnery/ui/auth";
import type { PlaygroundAuth } from "./auth";
import { noopLogger } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { OPERATOR_PASSWORD, OPERATORS } from "./auth";

/** Where the sign-in pages are mounted. */
export const AUTH_UI_BASE = "/auth";

/** The sign-in page's path. */
export const SIGN_IN_PATH = `${AUTH_UI_BASE}/sign-in`;

/** The sign-out page's path. */
export const SIGN_OUT_PATH = `${AUTH_UI_BASE}/sign-out`;

/**
 * The `unauthorized` option of `jobsUi()`, both `docsUi()` viewers and the
 * security UI: to the sign-in page, carrying `returnTo`. It is `authUi()`'s
 * own `unauthorized`, written out because those UIs are made first
 * (`sign-in.test.ts` holds the two equal).
 */
export const playgroundUnauthorized: DocsUiUnauthorizedOptions = {
  redirectTo: SIGN_IN_PATH,
  returnParam: "returnTo",
};

/**
 * Mounts the sign-in pages on `app`. `afterSignIn` is where a sign-in with
 * no address to go back to lands.
 */
export function mountSignIn(
  app: BunHttpAdapter,
  afterSignIn: string,
  playgroundAuth: PlaygroundAuth,
): AuthUi {
  const ui = authUi({
    auth: playgroundAuth.auth,
    basePath: AUTH_UI_BASE,
    afterSignIn,
    pages: { signUp: false },
    brand: { name: "bunnery playground" },
    // The pages build from source on the first request, so a change shows
    // after a restart (no stale dist/).
    dev: true,
    logger: noopLogger,
    // The seeded admin and the operators' password, where a person looks
    // for them: the fields' examples.
    messages: {
      en: {
        "auth.fields.identifierPlaceholder": OPERATORS[0].email,
        "auth.fields.emailPlaceholder": OPERATORS[0].email,
        "auth.fields.passwordPlaceholder": OPERATOR_PASSWORD,
      },
    },
  });
  app.use(ui.basePath, ui.router);
  return ui;
}
