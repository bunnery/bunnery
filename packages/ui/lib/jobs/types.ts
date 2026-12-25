import type { BunRouter, LoggerLike, RouterHandler } from "@bunnery/common";
import type { JobsApi } from "@bunnery/jobs";
import type { UiShell } from "../kit/browser/mount";
import type {
  UiAuthorizeResult,
  UiBrand,
  UiLayoutOptions,
  UiThemeInput,
} from "../kit/browser/shared";
import type { UnauthorizedOptions } from "../kit/browser/unauthorized";
import type { UiAuthorize } from "../kit/serve";
import type { JobsUiMessageKey } from "./browser/messages.gen";
import type { JobsUiConfig, JobsUiSections } from "./browser/config";
import type { UiServerOptions } from "../kit/serverOptions";

/** What {@link JobsUiOptions.authorize} is told about the request being decided. */
export interface JobsUiAuthorizeContext {
  /** `true` for a bundle file under `<basePath>/assets/`, `false` for the HTML shell. */
  asset: boolean;
  /** The request's full path, e.g. `"/jobs/queues/mail"` (no query string). */
  path: string;
}

/**
 * What `authorize` answers: the kit's {@link UiAuthorizeResult}, every UI's
 * (`true`/`false`, or `{ allow: true }` / `{ allow: false, status?: 401 | 403,
 * reason? }`), of which the API's own answer is a case. A denial is a 401
 * only when `status` is exactly `401`; any other `status` (a `429`, a `500`,
 * a string) is a 403, as the API does: fail closed. Rate limiting belongs in
 * `middleware`, which can answer 429 itself. Anything that is not one of
 * these shapes denies with 403.
 */
export type JobsUiAuthorizeResult = UiAuthorizeResult;

/**
 * Decides whether a request may load the UI: the kit's {@link UiAuthorize},
 * every UI's. May be async; a throw (or a rejection) is a 500. A denial is
 * 401 for `status: 401` and 403 for every other status; see
 * {@link JobsUiAuthorizeResult}.
 */
export type JobsUiAuthorize = UiAuthorize<JobsUiAuthorizeContext>;

/**
 * Where to send the browser when an authorization check fails, instead of
 * leaving it on a page whose screens report the failure. See
 * {@link JobsUiBaseOptions.unauthorized}; the fields are described on
 * `UnauthorizedOptions`, which `docsUi()` takes too.
 */
export type JobsUiUnauthorizedOptions = UnauthorizedOptions;

/** Options shared by both ways of pointing the UI at its API. */
export interface JobsUiBaseOptions extends UiServerOptions<JobsUiMessageKey> {
  /**
   * Header every mutation must carry, as the API's `csrf.header`, or `false`
   * for none (`config.csrfHeader` is then `null`). Unset: what `api` reports
   * once the API exposes it (`api.info.csrf.header`, feature-detected), else
   * none (`config.csrfHeader: null`). Until the API reports it, set it by hand
   * to match the API's `csrf.header`.
   */
  csrfHeader?: string | false;
  /**
   * Absolute path the UI is mounted at: no trailing slash, not `"/"`, segments
   * of letters, digits, `_`, `.`, `~` and `-`. Must not equal or sit under
   * the API's `basePath`. Defaults to `"/jobs"`.
   */
  basePath?: string;
  /** Page title and brand text. Defaults to `"Jobs"`. */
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
   * sides, 1 to 256 characters. The live socket is encrypted too, for an
   * API whose socket takes it (`websocket.encryption`). The page loads
   * `@bunnery/encryption`'s `createEncryptor()` at its first request, as a
   * chunk of its own. Needs `@bunnery/encryption`
   * installed; a wrong key or audience, or a missing package, is a
   * `ConfigError`. Default: none, plain requests.
   */
  encryption?: { publicKeys: string; audience?: string };
  /**
   * Parts and sections to show: the groups `manage` (every screen but the
   * API docs) and `docs`, and one key per section of `JOBS_SECTIONS`
   * (`overview`, `queues`, `workers`, `summoning`, `providers`, `runners`,
   * `events`; `docs` is both). Each defaults to `true`; `false` leaves the
   * section out of the nav, and its pages say it is not available here.
   * This is presentation, not access control: the API's permissions still
   * decide what a caller may read and do. Switching both `manage` and
   * `docs` off is a `ConfigError`.
   */
  sections?: Partial<JobsUiSections>;
  /**
   * Guards the shell and the bundle — **not** the data, which the API's own
   * `authorize` protects. Same result shape as the API's, and fails closed
   * the same way: a denial is 401 only for `status: 401` and 403 for any
   * other status (`429` included), an unrecognised answer is 403 and a throw
   * is 500. Omitted: everyone may load the page.
   */
  authorize?: JobsUiAuthorize;
  /**
   * Sends the browser to a sign-in (or any other) page when the caller is not
   * authorized, instead of showing the failure on every screen. Off by
   * default (today's behaviour: the shell answers a problem, screens show
   * their messages).
   *
   * With it set, for a status in `statuses` (`[401]` by default):
   *
   * - **The shell:** a browser navigation (`GET`/`HEAD` of a page, not a
   *   bundle file) that `authorize` denies answers `303 See Other` to `redirectTo`.
   *   A bundle file, and a request that is not a navigation (a script's
   *   `fetch`, an `Accept` without `text/html`), keep the problem answer.
   * - **The app:** the first API call (any query or mutation) or live-events
   *   message that fails with such a status sends the browser to `redirectTo` with
   *   `location.assign`, once per page load.
   *
   * A denial `middleware` answers itself is not redirected: only
   * `authorize`'s. The target is fixed here, never read from the request, so
   * it cannot be an open redirect. See {@link JobsUiUnauthorizedOptions}.
   */
  unauthorized?: JobsUiUnauthorizedOptions;
  /**
   * Middleware run before every UI route, on the `GET`/`HEAD` requests the UI
   * answers (session loading, a rate limiter). Runs before `authorize`.
   * Defaults to none.
   */
  middleware?: readonly RouterHandler[];
  /**
   * The colour theme. A scheme, `"system"` (the default, following
   * `prefers-color-scheme`), `"light"` or `"dark"`; or
   * `{ mode?, light?, dark? }` to also set colours: each scheme's map names
   * colour tokens (`accent`, `bg`, `surface`, …; the `UiColorToken` type) and
   * gives `#rgb` or `#rrggbb`. The colours are served as a stylesheet beside
   * the bundle (`<basePath>/assets/theme-<hash>.css`), and a pair that falls
   * below WCAG AA contrast is logged as a warning at startup.
   */
  theme?: UiThemeInput;
  /**
   * Where the content sits on a wide screen: `{ align?, scope?, maxWidth? }`.
   * `align` is `"center"` (the default), `"left"` or `"right"`; `scope` is
   * `"content"` (the default: the screen moves, the side nav stays at the
   * window's edge) or `"page"` (the side nav and the screen move as one
   * block); `maxWidth` is the content's width cap in CSS pixels, an integer
   * of at least 320 (default 1400). A screen no wider than the cap looks the
   * same whatever the alignment. `{ align: "left" }` is the layout before
   * this option existed.
   */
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
   * Where the bundle comes from. Unset (default): the prebuilt `dist/` when
   * present, else an in-memory `Bun.build` on the first request. `true`:
   * always build in memory. `false`: `dist/` is required — `jobsUi()` throws
   * a `ConfigError` without it.
   */
  dev?: boolean;
  /** Logger, or anything `resolveLogger` accepts. Defaults to a console logger. */
  logger?: LoggerLike;
}

/** `jobsUi()` beside a `createJobsApi` in the same process. */
export interface JobsUiApiOptions extends JobsUiBaseOptions {
  /**
   * The API this UI manages. Its `basePath`, WebSocket path/port and docs
   * paths are read from it.
   */
  api: JobsApi;
  /** Not with `api`. */
  apiUrl?: never;
}

/** `jobsUi()` for an API in another process or on another origin. */
export interface JobsUiUrlOptions extends JobsUiBaseOptions {
  /**
   * Base URL of the API, no trailing slash needed: a same-origin absolute
   * path (`"/jobs-api"`) or an `http(s)://` URL. Either way the path follows
   * `basePath`'s segment rules (checked on the string as written, so `..`, a
   * space or `%2F` is refused rather than normalised away) and may not carry
   * a query or a fragment; a URL may not carry credentials, and its path may
   * be empty (the API at the origin root). The WebSocket and docs paths are
   * then discovered by the app from `/meta` at runtime (`config.websocket`
   * and `config.docs` are `null`). A URL's origin is added to the CSP's
   * `connect-src` in `http(s)` and `ws(s)` form. A cross-origin API needs
   * CORS, CSRF and WebSocket origins configured on its side.
   */
  apiUrl: string;
  /** Not with `apiUrl`. */
  api?: never;
}

/** Options for `jobsUi()`: exactly one of `api` and `apiUrl`. */
export type JobsUiOptions = JobsUiApiOptions | JobsUiUrlOptions;

/** A mountable UI. */
export interface JobsUi {
  /**
   * Serves the shell and the bundle. Mount with `use(ui.basePath, ui.router)`,
   * on a @bunnery/common or a @bunnery/nest adapter.
   */
  readonly router: BunRouter;
  /** The normalised `basePath`, no trailing slash. */
  readonly basePath: string;
  /** The configuration injected into every page, frozen. */
  readonly config: Readonly<JobsUiConfig>;
}
