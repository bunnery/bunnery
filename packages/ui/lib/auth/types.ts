/**
 * `authUi()`'s options and result.
 */
import type { BunRouter, LoggerLike, RouterHandler } from "@bunnery/common";
import type { AuthUiDescription, describeAuth } from "@bunnery/auth/ui";
import type { UiLocaleOptions } from "../kit/browser/i18n/types";
import type { UiShell } from "../kit/browser/mount";
import type { UiLayoutOptions, UiThemeInput } from "../kit/browser/shared";
import type { UiServerOptions } from "../kit/serverOptions";
import type { AuthUiLinks } from "./browser/links";
import type { AuthUiMessageKey } from "./browser/messages.gen";

/**
 * Options for {@link authUi}. The language options (`locale`,
 * `fallbackLocale`, `locales`, `messages`) are every UI's: the pages' own
 * words, replaced key by key, and the languages offered. `messages` also
 * takes the keys the app's fields name (`authFields()`' `messages: {
 * maxLength: { key: "app.fields.companyTooLong" } }`), worded with the
 * rule's values as arguments (`{limit}`); a key neither the pages nor the
 * fields name is refused when `authUi()` is called. So is `encryption`,
 * which encrypts every call the pages make to better-auth.
 */
export interface AuthUiOptions
  extends
    UiLocaleOptions<AuthUiMessageKey | (`${string}.${string}` & {})>,
    Pick<UiServerOptions<AuthUiMessageKey>, "encryption"> {
  /**
   * The app's own `betterAuth({...})` instance, the one `mountAuth` serves.
   * The pages show only what it serves: `describeAuth()` from
   * `@bunnery/auth/ui` reads it once, at the first request.
   */
  auth: Parameters<typeof describeAuth>[0];
  /**
   * Absolute path the pages are mounted at: no trailing slash, not `"/"`,
   * segments of letters, digits, `_`, `.`, `~` and `-`. Defaults to
   * `"/auth"`. It may not be better-auth's base path or sit under it
   * (`mountAuth` answers every path there); better-auth's may sit under it
   * (`/auth` and `/auth/api`), and the pages' router leaves those paths
   * alone.
   */
  basePath?: string;
  /**
   * better-auth's base URL as the browser calls it: a path on this origin
   * (the default: the instance's own base path, `/api/auth` unless the app
   * set `basePath`), or an absolute `http(s)` URL for an auth server on
   * another origin, whose origin is added to the CSP's `connect-src`. That
   * server must list this page's origin in `trustedOrigins` and allow it in
   * CORS with credentials.
   */
  authBase?: string;
  /** Where a person goes after signing in, when no safe `returnTo` came with them: a path on this origin. Defaults to `"/"`. */
  afterSignIn?: string;
  /** Where a person goes after signing out: a path on this origin. Defaults to the sign-in page. */
  afterSignOut?: string;
  /**
   * The query parameter that carries where to go after signing in. Defaults
   * to `"returnTo"`, the other UIs' `unauthorized` default, so they agree.
   * Letters, digits, `_`, `.`, `~` and `-`.
   */
  returnParam?: string;
  /**
   * The absolute origins a `returnTo` may name besides this one
   * (`["https://admin.example.com"]`), each an `http(s)` origin with no path.
   * better-auth checks the target again against its `trustedOrigins`.
   * Defaults to none: only paths on this origin.
   */
  returnOrigins?: readonly string[];
  /**
   * Pages to hide that the instance serves: `{ signUp: false }` keeps sign-up
   * out of the pages (a closed beta that signs people up by invitation), and
   * `{ forgotPassword: false }` the reset link. A page can only be hidden,
   * never shown without better-auth serving it.
   */
  pages?: {
    /** `false` hides the sign-up page and its links. */
    signUp?: boolean;
    /** `false` hides the forgot-password page and its link. */
    forgotPassword?: boolean;
  };
  /**
   * The two-factor prompt. `trustDevice: true` shows "Trust this device",
   * which skips the second step on that browser for better-auth's
   * `trustDeviceMaxAge` (30 days by default). Off by default: a trusted
   * device signs in with the password alone, so a step-up that asks for an
   * authenticator's code can never be met there.
   */
  twoFactor?: {
    /** `true` shows "Trust this device" on the prompt. Default: `false`. */
    trustDevice?: boolean;
  };
  /**
   * "Confirm it's you" (`<basePath>/confirm`, `links.confirm`) over
   * @bunnery/auth's `stepUpHandler` at `endpoint`: the signed-in person enters
   * their password, then an authenticator's code when two-factor is on, and
   * gets a fresh session. The account pages send people there when a change
   * needs a recent sign-in, and come back; a step-up's `challenge` may name
   * it too, as a popup that tells the window that opened it, as the security
   * UI's step-up page does. Omitted, `/confirm` offers to sign in again
   * instead, as it does for an account that signs in without a password.
   */
  stepUp?: {
    /**
     * The step-up handler's base path, on the pages' own origin (an absolute
     * path such as `"/api/auth-step-up"`; a URL is refused). Not under
     * `basePath`, nor under better-auth's base path.
     */
    endpoint: string;
  };
  /**
   * How the pages present the app's own fields, by name: `label`,
   * `placeholder`, `help`, `order` (lower first) and `hidden` (an optional
   * field only). Presentation only: the rules are always the server's.
   */
  fields?: Readonly<
    Record<
      string,
      {
        /** The label in place of the field's own. */
        label?: string;
        /** A realistic example in place of the field's own placeholder. */
        placeholder?: string;
        /** Help text in place of the field's own. */
        help?: string;
        /** Where it sits among the fields: lower first, ties in the declared order. */
        order?: number;
        /** `true` leaves an optional field out of the forms. */
        hidden?: boolean;
      }
    >
  >;
  /**
   * The CAPTCHA widgets the pages draw, above a form's button, when a
   * request needs a token: better-auth's `captcha` plugin's on its
   * endpoints (Turnstile, hCaptcha, reCAPTCHA; the action is the plugin's
   * `expectedAction`), and a request defence's refusal
   * (`@bunnery/security`'s CAPTCHA rules), retried once with the token.
   * The widgets' hosts are added to the page's CSP. No CAPTCHA code loads
   * until one is needed.
   */
  captcha?: {
    /**
     * The public site key, for a provider whose better-auth options carry
     * none (Turnstile, reCAPTCHA). The plugin's own wins when it has one.
     */
    siteKey?: string;
    /** reCAPTCHA's version: `2` (the checkbox) or `3` (no widget, a score). Default `3`. */
    version?: 2 | 3;
    /**
     * The widgets a request defence may ask for (`"turnstile"`,
     * `"hcaptcha"`, `"recaptcha"`), so the CSP lets their scripts load.
     * The proof of work needs none. Defaults to none: the plugin's widget
     * alone.
     */
    widgets?: readonly ("turnstile" | "hcaptcha" | "recaptcha")[];
  };
  /** The page frame: `"card"`, a centred card (the default and, for now, the only one). */
  frame?: "card";
  /**
   * The app's brand: `{ name, logo?, logoDark?, homeUrl? }`. `name` is the
   * logo's `alt` text and follows the page title; `logo` and `logoDark` are
   * paths on this origin or `data:image/svg+xml` URLs (the CSP's
   * `img-src 'self' data:`); `homeUrl` is a path or `http(s)` URL the logo
   * links to. Brand colours go through `theme`.
   */
  brand?: {
    /** The app's name. */
    name: string;
    /** The logo, a path on this origin or a `data:image/svg+xml` URL. */
    logo?: string;
    /** The logo on a dark background. Defaults to `logo`. */
    logoDark?: string;
    /** Where the logo links: a path, or an `http(s)` URL. */
    homeUrl?: string;
  };
  /** Page title. Defaults to `"Sign in"`; the brand's name follows it. */
  title?: string;
  /**
   * The colour theme (the kit's option): `"system"` (the default), `"light"`
   * or `"dark"`, or `{ mode?, light?, dark? }` to also set colours, checked
   * for contrast at start-up.
   */
  theme?: UiThemeInput;
  /** Where the account pages' content sits on a wide screen (the kit's option). */
  layout?: UiLayoutOptions;
  /** How much of its own frame the UI draws (the kit's option). Defaults to `"full"`. */
  shell?: UiShell;
  /**
   * Middleware run before every route, on the `GET`/`HEAD` requests the
   * pages answer (a host's own rate limit or logging). Defaults to none.
   * There is no `authorize`: these pages are for people not signed in yet.
   */
  middleware?: readonly RouterHandler[];
  /**
   * Where the bundle comes from. Unset (default): the prebuilt `dist/` when
   * present, else an in-memory `Bun.build` on the first request. `true`:
   * always build in memory. `false`: `dist/` is required.
   */
  dev?: boolean;
  /** Logger, or anything `resolveLogger` accepts. Defaults to a console logger. */
  logger?: LoggerLike;
}

/** The sign-in pages, ready to mount. */
export interface AuthUi {
  /** Serves the pages, their bundle and `config.json`. Mount with `app.use(ui.basePath, ui.router)`. */
  readonly router: BunRouter;
  /** The normalised `basePath`, no trailing slash. */
  readonly basePath: string;
  /** The pages' addresses, for e-mails and better-auth's options (`authUiLinks` for this `basePath`). */
  readonly links: AuthUiLinks;
  /**
   * The other UIs' `unauthorized` option pointing here
   * (`jobsUi({ unauthorized: ui.unauthorized })`): a `401` sends the browser
   * to the sign-in page with the page it was on as `returnTo`.
   */
  readonly unauthorized: {
    /** The sign-in page. */
    readonly redirectTo: string;
    /** The query parameter carrying the page to return to. */
    readonly returnParam: string;
  };
  /** The instance's description, as the pages read it; computed once. */
  readonly description: Promise<AuthUiDescription>;
}
