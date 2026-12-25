/**
 * `@bunnery/ui/idle/mount`'s types: what a host's own page imports to put
 * @bunnery/security's idle timeout over itself, with the security UI's
 * warning popup, lock screen and signed-out screen (bunnery/bunnery#1219).
 * The function is the prebuilt browser module `dist/idle/mount/index.js`
 * (React bundled in), which `exports["./idle/mount"]` points at; this file
 * only declares it, so the published types name no React or app type, and
 * a host on any framework (or none) can use it.
 */
import type {
  MountElement,
  MountOptions,
  MountTheme,
} from "../kit/browser/mount";
import type { UiIdleText } from "../kit/browser/idleText";
import type { UiLocaleOptions } from "../kit/browser/i18n/types";
import type { UiBrand } from "../kit/browser/shared";
import type { IdleUiMessageKey } from "./browser/messages.gen";

/**
 * What a host reports that the page cannot see itself: `navigation`
 * (another screen of its router), `read` (data loaded by hand, a filter or
 * the next page) or `write` (a change, which the server counts itself).
 */
export type IdleHostActivity = "navigation" | "read" | "write";

/** Why the host's own API refused the session: `401 session_expired` or `session_locked`. */
export type IdleRefusal = "expired" | "locked";

/**
 * What {@link mountIdleTimeout} takes: where the control plane's session
 * routes are, how to reach them, and the language, wording and theme of its
 * screens. The language options (`locale`, `fallbackLocale`, `locales`,
 * `messages`, `localeSource`) are every mount's, and `messages` takes the
 * idle timeout's keys ({@link IdleUiMessageKey}): `kit.idle.warningTitle`,
 * `kit.idle.timeLeft`, `kit.idle.triesLeft`, ….
 */
export interface IdleMountOptions
  extends
    Pick<
      MountOptions,
      | "theme"
      | "themeSource"
      | "localeSource"
      | "headers"
      | "credentials"
      | "fetch"
      | "encryptor"
    >,
    UiLocaleOptions<IdleUiMessageKey> {
  /**
   * The control plane API's base URL (`createSecurityApi`'s `basePath`, or
   * an origin-qualified URL): its `GET /session`, `POST /session/activity`,
   * `POST /session/unlock` and `POST /session/end` are what the timeout
   * runs on. Required.
   */
  apiBase: string;
  /**
   * The header every `POST` carries. Default: @bunnery/security's,
   * `"x-bun-security-csrf"`. The type is every UI's (`string | false`), but
   * the control plane checks one on every change, so `false` throws a
   * `TypeError`, as a value that is not a header name does.
   */
  csrfHeader?: string | false;
  /**
   * The app's name in the screens: `"Back office"` gives "Back office is
   * locked". Default: `brand`'s name, else `"This page"`.
   */
  appName?: string;
  /**
   * The app's brand, as every UI takes it (`{ name, logo?, logoDark?,
   * homeUrl? }`): its logo above the lock screen's title, its name the
   * default `appName`. A bad value throws a `TypeError`. Default: none.
   */
  brand?: UiBrand;
  /** Who is signed in, shown on the lock screen (`"Ada Obi (ada@example.com)"`). Default: nobody named. */
  who?: string;
  /**
   * The screens' wording, as `securityUi()`'s `idleText` (the same keys,
   * placeholders and checks): each key a shorthand for the message
   * `kit.idle.<key>` of the language shown, so a key also set in `messages`
   * throws a `TypeError`. Deprecated, with one console warning naming the
   * `messages` keys to use instead; removed in 5.0. Default: every default
   * wording.
   */
  idleText?: UiIdleText;
  /**
   * Where the screens' root (`<div data-bun-ui="idle">`) is appended.
   * Default: the stage's document's `<body>`. Never inside the stage, which
   * leaves the document while the page is covered.
   */
  container?: MountElement;
  /** Hide the address bar's query and hash while covered (they can hold personal data), and put them back after. Default `false`. */
  hideQuery?: boolean;
  /** "Sign in again" on the signed-out screen. Default: reload the page, which the host's own sign-in takes over. */
  onSignIn?: () => void;
  /** Called once signing out finished (the session ended, the host's cookies cleared): the host may send the person to its sign-in at once. */
  onSignedOut?: () => void;
  /**
   * Called with whether the host's page is out of the document: `true` at
   * mount (until the first answer), then `false` when it shows, `true` again
   * when it is locked or signed out, and so on, once per change. A host
   * stops polling while it is out, as its calls would be refused, and reads
   * its data afresh when it is back.
   */
  onCoveredChange?: (covered: boolean) => void;
  /** Called when a different person signed in meanwhile (in another tab): the host drops what it cached of the last one. */
  onIdentityChange?: () => void;
}

/** What {@link mountIdleTimeout} returns: the handle a host drives the timeout with. */
export interface IdleTimeout {
  /** Reports an activity the page cannot see itself ({@link IdleHostActivity}). Pointer, keyboard and scroll activity anywhere on the page is seen already. */
  report: (kind: IdleHostActivity) => void;
  /** The host's own API refused the session for the timeout: the page is covered and the server asked, at once rather than at the next check. */
  refused: (reason: IdleRefusal) => void;
  /** Signs out now: the session ends and the signed-out screen shows. */
  signOut: () => void;
  /** Whether the host's page is out of the document now (before the first answer, locked or signed out). */
  covered: () => boolean;
  /** Applies a scheme or a theme object to the screens' root (`"inherit"` reads `themeSource` again). A bad value throws a `TypeError`. */
  setTheme: (theme: MountTheme) => void;
  /**
   * Shows the screens in another language (a BCP 47 tag, matched against
   * the offered locales), or `"auto"` to choose again from `localeSource`,
   * the browser's languages and `fallbackLocale`. The language loads first
   * and the text changes in one render, `lang` and `dir` on the screens'
   * root with it.
   *
   * @throws A `TypeError` for a value that is neither `"auto"` nor a tag.
   */
  setLocale: (locale: "auto" | (string & {})) => void;
  /** Stops the timeout and removes its screens, putting the stage back if it was out. A second call does nothing. */
  unmount: () => void;
}

/**
 * Puts @bunnery/security's idle timeout over a host's page: `stage` (the
 * host app's root element) is taken out of the document while the session
 * is being checked, is locked or has ended, and put back as it was when it
 * is unlocked; the warning popup, the lock screen (password and/or
 * authenticator code, as the session's `unlockWith` says, with the tries
 * left) and the signed-out screen render in a root of their own. Link
 * `@bunnery/ui/idle/mount.css` too. It asks `GET /session` at once, so the
 * server knows this page can show a lock screen.
 *
 * @throws A `TypeError` for a `stage` that is not an element, a missing `apiBase`, a bad `fetch`, `encryptor` or `csrfHeader`, a bad `brand` or `idleText`, or a language option of the wrong shape.
 */
export declare function mountIdleTimeout(
  stage: MountElement,
  options: IdleMountOptions,
): IdleTimeout;

export type {
  HostColorScheme,
  MountElement,
  MountOptions,
  MountTheme,
} from "../kit/browser/mount";
export type { UiIdleText } from "../kit/browser/idleText";
export type { UiBrand } from "../kit/browser/shared";
export type { IdleUiMessageKey, IdleUiText } from "./browser/messages.gen";
