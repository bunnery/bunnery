/** `securityUi()`'s options and result. */
import type { BunRouter, LoggerLike, RouterHandler } from "@bunnery/common";
import type { SecurityApi } from "@bunnery/security/control";
import type { UiShell } from "../kit/browser/mount";
import type {
  UiBrand,
  UiLayoutOptions,
  UiThemeInput,
} from "../kit/browser/shared";
import type { UnauthorizedOptions } from "../kit/browser/unauthorized";
import type { SecurityUiMessageKey } from "./browser/messages.gen";
import type { UiAuthorize, UiAuthorizeContext } from "../kit/serve";
import type { SecurityIdleText, SecurityUiConfig } from "./browser/config";
import type { SecurityUiSectionId } from "./browser/sections";
import type { UiServerOptions } from "../kit/serverOptions";

/** What `authorize` is told about the request. */
export type SecurityUiAuthorizeContext = UiAuthorizeContext;

/**
 * Guards the shell and the bundle (not the data, which the API's own
 * authentication guards): the kit's {@link UiAuthorize}, every UI's. It
 * answers a `UiAuthorizeResult`: `true`/`false`, or `{ allow: true }`
 * / `{ allow: false, status?: 401 | 403, reason? }`. May be async; a throw
 * (or a rejection) is a 500, and at run time any other answer denies with
 * 403.
 */
export type SecurityUiAuthorize = UiAuthorize<SecurityUiAuthorizeContext>;

/**
 * The step-up page (`<basePath>/step-up`): a page of this UI, without its
 * frame, that confirms the signed-in operator again (a password, then a code
 * from an authenticator app) over a step-up handler's HTTP routes, then
 * tells the window that opened it (`{ type: "bun-security:step-up", ok: true }`)
 * and closes. @bunnery/auth's `stepUpHandler` serves those routes.
 */
export interface SecurityUiStepUpOptions {
  /**
   * The step-up handler's base path, on this UI's origin (an absolute path
   * such as `"/api/auth-step-up"`; a URL is refused). Not under the UI's
   * `basePath`, whose catch-all would answer it.
   */
  endpoint: string;
}

/** The options every form of `securityUi()` takes. */
export interface SecurityUiBaseOptions extends UiServerOptions<SecurityUiMessageKey> {
  /** Absolute path the UI is mounted at; not under the API's. Default `"/security"`. */
  basePath?: string;
  /** Page title and brand text. Default `"Security"`. */
  title?: string;
  /**
   * The app's brand, `{ name, logo?, logoDark?, homeUrl? }` (every UI's
   * option): its logo and name before the title in the header, and its name
   * after the page's `<title>`. `logo` and `logoDark` are paths on this
   * origin or `data:image/svg+xml` URLs; `homeUrl` a path or an `http(s)`
   * URL. A bad value is a `ConfigError`. Default: none.
   */
  brand?: UiBrand;
  /**
   * Origins the page may load images from besides its own, such as
   * `["https://cdn.example.com"]`: added to its Content-Security-Policy's
   * `img-src`, so a `brand.logo` may sit on one of them. Each must be an
   * `http(s)` origin with no path; a bad value is a `ConfigError`.
   * Default: none, images from this origin and `data:` URLs only.
   */
  imageSources?: readonly string[];
  /**
   * A stylesheet of yours on this origin (`"/brand.css"`), linked after the
   * UI's own so its rules win: set the documented custom properties there.
   * A path starting with one `/`; a bad value is a `ConfigError`.
   * Default: none.
   */
  stylesheet?: string;
  /**
   * Encrypts every request the page sends to the API, and opens every
   * answer, for an API behind `encryptedRoute()` of `@bunnery/encryption`:
   * `publicKeys` is the public key (`bxp1.…`) of the decryptor it opens
   * them with, and `audience` the name that decryptor checks, when it was
   * given one (`createDecryptor({ audience })`): the same string on both
   * sides, 1 to 256 characters. The page loads `@bunnery/encryption`'s
   * `createEncryptor()` at its first request, as a chunk of its own, and
   * its step-up page encrypts too. Needs `@bunnery/encryption`
   * installed; a wrong key or audience, or a missing package, is a
   * `ConfigError`. Default: none, plain requests.
   */
  encryption?: { publicKeys: string; audience?: string };
  /**
   * The header every mutation carries, as the API's `csrf.header`. Default
   * the API's default, `x-bun-security-csrf`; `/meta` reports the real one
   * once signed in. The type is every UI's (`string | false`), but the
   * security API checks one on every change, so `false` is a `ConfigError`.
   */
  csrfHeader?: string | false;
  /** Guards the shell and the bundle. Omitted: everyone may load the page. */
  authorize?: SecurityUiAuthorize;
  /** Sends the browser to a sign-in page on an authorization failure (the kit's option). */
  unauthorized?: UnauthorizedOptions;
  /** Middleware before every UI route (session loading, a rate limiter). */
  middleware?: readonly RouterHandler[];
  /** The colour theme (the kit's option). Default `"system"`. */
  theme?: UiThemeInput;
  /** Where the content sits on a wide screen (the kit's option). */
  layout?: UiLayoutOptions;
  /**
   * How much of its own frame the UI draws (the kit's option):
   * `"full"` (the default) its header and side nav; `"tabs"` a compact
   * bar of its sections and working controls above the screen; `"none"` the
   * screen alone, for a page whose own menu is the nav. A host that mounts
   * the UI in its own page passes it to the mount function instead.
   */
  shell?: UiShell;
  /**
   * Sections to show, by id (`SECURITY_SECTIONS`' ids: `analytics`,
   * `services`, `policies`, `rules`, `lists`, `bans`, `events`, `audit`,
   * `approvals`, `agents`, `alerts`, `sessions`, `api`). Each defaults to
   * `true`; `false` leaves the section out of the nav, and its pages say it
   * is not available here. This is presentation, not access control: the
   * API's permissions still decide what an operator may read and do. An
   * unknown id, a value that is not a boolean, or every section off is a
   * `ConfigError`.
   */
  sections?: Partial<Record<SecurityUiSectionId, boolean>>;
  /**
   * Serves the step-up page at `<basePath>/step-up` ({@link SecurityUi.stepUpUrl}),
   * over the step-up handler at `endpoint`. Omitted: no step-up page.
   */
  stepUp?: SecurityUiStepUpOptions;
  /**
   * The idle timeout's wording: the warning's and the lock screen's headings,
   * the tab's title while covered and the signed-out sentence, each with
   * `{app}` (and, signed out, `{duration}`) filled in. A key left out keeps
   * its default. Checked: non-empty strings, 120 characters at most (400 for
   * `signedOut`), known placeholders only.
   */
  idleText?: SecurityIdleText;
  /** Where the bundle comes from: unset, `dist/` when present else built in memory; `true` always build; `false` require `dist/`. */
  dev?: boolean;
  /** Logger, or anything `resolveLogger` accepts. */
  logger?: LoggerLike;
}

/** `securityUi()` over a `createSecurityApi()` in the same process. */
export interface SecurityUiApiOptions extends SecurityUiBaseOptions {
  /** The API this UI manages: its `basePath` and break-glass setting are read from it. */
  api: SecurityApi;
  /** Not with `api`. */
  apiUrl?: never;
  /** Not with `api`: read from it. */
  breakGlass?: never;
}

/** `securityUi()` over an API elsewhere. */
export interface SecurityUiUrlOptions extends SecurityUiBaseOptions {
  /** Where the API is: a same-origin absolute path or an `http(s)` URL. */
  apiUrl: string;
  /** Not with `apiUrl`. */
  api?: never;
  /** Whether that API's break-glass account is configured (the sign-in form is offered only then). Default `false`. */
  breakGlass?: boolean;
}

/** `securityUi()`'s options. */
export type SecurityUiOptions = SecurityUiApiOptions | SecurityUiUrlOptions;

/** What `securityUi()` returns. */
export interface SecurityUi {
  /** Serves the shell and the assets: mount it with `app.use(ui.basePath, ui.router)`. */
  readonly router: BunRouter;
  /** Where to mount it. */
  readonly basePath: string;
  /** The configuration the app is given. */
  readonly config: SecurityUiConfig;
  /**
   * The step-up page's path (`"<basePath>/step-up"`), for @bunnery/auth's
   * `sessionStepUp({ challenge })`; `undefined` without the `stepUp` option.
   */
  readonly stepUpUrl: string | undefined;
}
