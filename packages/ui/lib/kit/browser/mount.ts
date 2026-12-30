/**
 * What every UI's mount function takes (`mountJobsUi`, `mountSecurityUi`,
 * `mountDocsUi`): the kit's
 * {@link MountOptions}, beside each UI's own config. Browser-safe: types,
 * frozen constants and pure functions, no domain package, nothing done at
 * load. Each UI's `/<ui>/browser` entry re-exports it.
 */
import type { UiLocaleOptions } from "./i18n/types";
import type {
  UiAlign,
  UiBrand,
  UiDensity,
  UiLayoutOptions,
  UiLayoutScope,
  UiTheme,
  UiThemeColors,
} from "./shared";
import { MIN_UI_MAX_WIDTH } from "./shared";

/**
 * How much of its own frame a UI draws (the `shell` option): `"full"` its
 * header and side nav, as the shell does; `"tabs"` a compact bar of its
 * sections above the screen; `"none"` the screen alone, the host's own menu
 * being the nav.
 */
export type UiShell = "full" | "tabs" | "none";

/** Every {@link UiShell}, in order of how much they draw. */
export const UI_SHELLS: readonly UiShell[] = Object.freeze([
  "full",
  "tabs",
  "none",
]);

/** Whether a value is a {@link UiShell}: what an app checks before using its config's. */
export function isUiShell(value: unknown): value is UiShell {
  return UI_SHELLS.some((shell) => shell === value);
}

/** The `shell` a shell page draws when the option is unset. */
export const DEFAULT_PAGE_SHELL: UiShell = "full";

/** The `shell` a mounted UI draws when the option is unset: none, since the host page draws the frame. */
export const DEFAULT_MOUNT_SHELL: UiShell = "none";

/**
 * A mounted UI's look: a scheme, {@link UiTheme} or `"inherit"`, the host's
 * (its {@link MountOptions.themeSource}, else `prefers-color-scheme`); or
 * an object that also sets colours, as the server functions' `theme` does,
 * applied as custom properties on the mount element alone.
 */
export type MountTheme =
  | UiTheme
  | "inherit"
  | {
      /** The scheme, as the string form. Default: `"inherit"`. */
      mode?: UiTheme | "inherit";
      /** Colours for the light scheme, each `#rgb` or `#rrggbb`. Default: the built-in ones. */
      light?: UiThemeColors;
      /** Colours for the dark scheme, each `#rgb` or `#rrggbb`. Default: the built-in ones. */
      dark?: UiThemeColors;
    };

/** The scheme a host reports through {@link MountOptions.themeSource}. */
export type HostColorScheme = "light" | "dark";

/**
 * The scheme to apply for a mounted `theme` (its `mode` in the object form): a named one as it is;
 * `"inherit"` is what `themeSource` reports, or `"system"` (follow
 * `prefers-color-scheme`) without one or when it reports something else.
 */
export function resolveMountTheme(
  theme: MountTheme,
  themeSource?: MountOptions["themeSource"],
): UiTheme {
  const mode = typeof theme === "object" ? (theme.mode ?? "inherit") : theme;
  if (mode !== "inherit") return mode;
  const reported = themeSource?.();
  return reported === "light" || reported === "dark" ? reported : "system";
}

/**
 * A mounted UI's `layout`: the shell's {@link UiLayoutOptions}, whose
 * `maxWidth` may also be `"none"` (no cap: the host's content area decides
 * the width).
 */
export interface MountLayoutOptions extends Omit<UiLayoutOptions, "maxWidth"> {
  /** The content's width cap in CSS pixels, or `"none"` for no cap. Default: `"none"`. */
  maxWidth?: number | "none";
}

/** {@link MountLayoutOptions} once resolved: every field set. */
export interface MountLayout {
  /** Where the content sits when it is narrower than the host's area. */
  align: UiAlign;
  /** What `align` moves. */
  scope: UiLayoutScope;
  /** The content's width cap in CSS pixels, or `"none"`. */
  maxWidth: number | "none";
  /** How tightly tables and lists are set. */
  density: UiDensity;
}

/** The layout a mounted UI has when `layout` is unset, or a field of it is. */
export const DEFAULT_MOUNT_LAYOUT: Readonly<MountLayout> = Object.freeze({
  align: "left",
  scope: "content",
  maxWidth: "none",
  density: "compact",
});

/**
 * Resolves a mounted `layout`, field by field over
 * {@link DEFAULT_MOUNT_LAYOUT}. Throws a `TypeError` naming the field for a
 * value the shell's `layout` option would refuse too.
 */
export function resolveMountLayout(options?: MountLayoutOptions): MountLayout {
  if (options === undefined) return { ...DEFAULT_MOUNT_LAYOUT };
  if (typeof options !== "object" || options === null) {
    throw new TypeError(
      "layout must be an object of { align?, scope?, maxWidth?, density? }",
    );
  }
  const align = options.align ?? DEFAULT_MOUNT_LAYOUT.align;
  if (align !== "left" && align !== "center" && align !== "right") {
    throw new TypeError(`layout.align must be "left", "center" or "right"`);
  }
  const scope = options.scope ?? DEFAULT_MOUNT_LAYOUT.scope;
  if (scope !== "content" && scope !== "page") {
    throw new TypeError(`layout.scope must be "content" or "page"`);
  }
  const maxWidth = options.maxWidth ?? DEFAULT_MOUNT_LAYOUT.maxWidth;
  if (
    maxWidth !== "none" &&
    !(Number.isInteger(maxWidth) && maxWidth >= MIN_UI_MAX_WIDTH)
  ) {
    throw new TypeError(
      `layout.maxWidth must be "none" or an integer of at least ${MIN_UI_MAX_WIDTH}`,
    );
  }
  const density = options.density ?? DEFAULT_MOUNT_LAYOUT.density;
  if (density !== "compact" && density !== "comfortable") {
    throw new TypeError(`layout.density must be "compact" or "comfortable"`);
  }
  return { align, scope, maxWidth, density };
}

/**
 * What {@link MountOptions.encryptor} takes: what `createEncryptor()` of
 * `@bunnery/encryption` returns, spelled by the two members a UI uses, so
 * these declarations name no package an app may not have. Both members are
 * the encryptor's internal ones: nothing for an app to call.
 */
interface MountEncryptor {
  /** Loads `encryptedFetch()` for this encryptor, sending through `fetch` when given. */
  readonly "~fetch": (options?: {
    /** What sends the encrypted request. Default: the page's `fetch`. */
    fetch?: (request: Request) => Promise<Response>;
  }) => Promise<(input: string, init?: RequestInit) => Promise<Response>>;
  /** Loads what opens an encrypted connection: a socket whose messages are encrypted on the way. */
  readonly "~channel": () => Promise<
    (url: string, protocols: readonly string[]) => MountEncryptedSocket
  >;
}

/** The part of an encrypted connection a UI uses; a listener's parameter is `never`, so that any socket of this shape is one. */
interface MountEncryptedSocket {
  /** `0` until the server has accepted it, then as a `WebSocket`'s. */
  readonly readyState: number;
  /** Bytes waiting to be sent. */
  readonly bufferedAmount: number;
  /** Sends a text message. */
  readonly send: (data: string) => void;
  /** Closes it. */
  readonly close: (code?: number, reason?: string) => void;
  /** Called once it is open. */
  onopen: ((event: never) => void) | null;
  /** Called with each message. */
  onmessage: ((event: never) => void) | null;
  /** Called at the end. */
  onclose: ((event: never) => void) | null;
}

/**
 * The options every UI's mount function takes besides its own config
 * (its frame, layout, theme, language and sections). Every field is
 * optional. The language options (`locale`, `fallbackLocale`, `locales`,
 * `messages`) are the served UI's; their shape is checked at mount (a
 * `TypeError`), and a message whose arguments or tags do not match the
 * English is skipped with one console warning when it is first shown.
 */
export interface MountOptions extends UiLocaleOptions {
  /** How much of its own frame the UI draws. Default: {@link DEFAULT_MOUNT_SHELL}, `"none"`. */
  shell?: UiShell;
  /**
   * The app's brand, as the server functions take it (`{ name, logo?,
   * logoDark?, homeUrl? }`), drawn before the title by the `"full"` and
   * `"tabs"` shells; the default `"none"` draws nothing, your page being the
   * frame. A bad value throws a `TypeError`. Default: none.
   */
  brand?: UiBrand;
  /**
   * The scheme, or `{ mode?, light?, dark? }` with colours as the server
   * functions take them, applied to the mount element, never to `<html>`.
   * A pair of colours below WCAG AA contrast is warned about in the
   * console; a bad value throws a `TypeError`. Default: `"inherit"`.
   */
  theme?: MountTheme;
  /**
   * The host's scheme, read when `theme` is `"inherit"` (at mount and on
   * `setTheme("inherit")`): `"light"` or `"dark"`, anything else meaning
   * "follow `prefers-color-scheme`". Default: none.
   */
  themeSource?: () => HostColorScheme | undefined;
  /**
   * The host's language, read when `locale` is `"auto"` (at mount and on
   * `setLocale("auto")`): a BCP 47 tag, matched against the offered
   * locales as the shell matches `Accept-Language`. Without it, or when it
   * matches none, the browser's languages decide, then `fallbackLocale`.
   * Default: none.
   */
  localeSource?: () => string | undefined;
  /**
   * Called with the locale shown (a canonical BCP 47 tag) once the UI has
   * first rendered, and again after each change has rendered: a
   * `setLocale()`, the reader's choice in the language picker, `"auto"`
   * choosing again. For a host that follows the UI's language (its own
   * menu's, its `<html lang>`). Default: none.
   */
  onLocaleChange?: (locale: string) => void;
  /** Where the content sits, applied to the mount element. Default: {@link DEFAULT_MOUNT_LAYOUT}. */
  layout?: MountLayoutOptions;
  /** Headers added to every API request, called per request so a token can rotate. Default: none. */
  headers?: () => NonNullable<RequestInit["headers"]>;
  /** The API requests' and live streams' `credentials`. Default: `"same-origin"`. */
  credentials?: NonNullable<RequestInit["credentials"]>;
  /**
   * What sends every API request the UI makes, its live stream's included,
   * in place of the page's `fetch`: to add tracing, retry or sign requests,
   * or to send them some other way. It is called as `fetch(url, init)`: `url`
   * is a string, the API's address under `apiBase` (or the document's, for
   * the docs viewer) with its query; `init` has the `method`, the `headers`
   * (the UI's own, the CSRF header among them, over those of `headers()`),
   * the `credentials`, the `body` (a string) when there is one, and the
   * `signal` that cancels it. It returns the `Response` as `fetch` would,
   * its body unread. With `encryptor`, it is given the encrypted request
   * instead: the same address, the headers with the encryption's own, and
   * the encrypted bytes for a body (a `Uint8Array`). Default: the page's
   * `fetch`, looked up per request.
   */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /**
   * Encrypts the API requests the UI makes, and opens each reply: what
   * `createEncryptor()` of `@bunnery/encryption` returns, for the API's public
   * key. The API sits behind `encryptedRoute()` of `@bunnery/encryption/http`.
   * The UI loads what it needs from the encryptor when it sends its first
   * request, so an app that does not pass one bundles none of it. With
   * `fetch` too, the encrypted request is sent through `fetch`. The jobs UI
   * encrypts its live-events socket with it too, when the API's socket takes
   * encrypted connections (`websocket.encryption` of `createJobsApi`), and
   * opens none otherwise. The docs viewer encrypts its document and the
   * try-it request of each operation the document marks with
   * `x-bunnery-encryption`, and tries the others in plain text. Default:
   * none, and requests go in plain text.
   */
  encryptor?: MountEncryptor;
  /**
   * Called with the full path (under `basePath`, with its query) instead of
   * `pushState`, for a host whose router owns history; `replace` is set for a
   * navigation that should replace the current entry (a filter typed into
   * the query, a redirect). The UI shows the new screen at once; the host
   * calls the mounted UI's `navigate()` when its own route changes (back,
   * forward, its menu). Default: the UI pushes history itself.
   */
  onNavigate?: (path: string, options: { replace: boolean }) => void;
  /**
   * Called with the status of an API answer the UI's `unauthorized` rule
   * lists (401 by default), instead of the redirect. Default: the kit's
   * `unauthorized` behaviour.
   */
  onUnauthorized?: (status: number) => void;
}

/**
 * The element a UI mounts into: any DOM `Element`, spelled structurally so
 * these declarations need no DOM library (a server program importing them
 * stays DOM-free). The mount functions check it is a real element.
 */
export interface MountElement {
  /** The document it belongs to. */
  readonly ownerDocument: object | null;
  /** Appends children: where the UI's root goes. */
  append: (...nodes: never[]) => void;
}

/**
 * What a mount function returns: the handle a host drives the UI with. `S`
 * is the UI's section ids (`JobsSectionId`); a UI without sections (the
 * sign-in pages) has none.
 */
export interface MountedUi<S extends string = never> {
  /** Shows the screen at `path` (under the UI's `basePath`, `"/queues"`) without a page load. */
  navigate: (path: string) => void;
  /** Applies a scheme or a theme object to the mount element (`"inherit"` reads `themeSource` again). A bad value throws a `TypeError`. */
  setTheme: (theme: MountTheme) => void;
  /**
   * Shows the UI in another language (a BCP 47 tag, matched against the
   * offered locales), or `"auto"` to choose again from `localeSource`, the
   * browser's languages and `fallbackLocale`. The language loads first and
   * the text changes in one render, `lang` and `dir` with it.
   *
   * @throws A `TypeError` for a value that is neither `"auto"` nor a tag.
   */
  setLocale: (locale: "auto" | (string & {})) => void;
  /**
   * Each section's name as the UI shows it now, by its id, for a host's own
   * side menu: in the locale shown, from the host's messages, a built-in
   * translation, a source or a machine translator, else English. English
   * until the UI first renders; `{}` for a UI without sections. The
   * `onSectionLabels` option tells the host when they change.
   */
  sectionLabels: () => Readonly<Record<S, string>>;
  /** Tears the UI down: no element, listener, timer or stream outlives it. A second call does nothing. */
  unmount: () => void;
}

/** A header name (an RFC 9110 token), as the server functions' `csrfHeader` takes it. */
const MOUNT_HEADER_NAME = /^[!#$%&'*+.^`|~\w-]+$/;

/**
 * A mount's `csrfHeader`, checked as the server functions check theirs: a
 * header name, or `false` (or `null`) for none, the default.
 *
 * @param fn The mount function, named in the error (`"mountJobsUi"`).
 * @throws A `TypeError` for anything else.
 */
export function resolveMountCsrfHeader(
  value: string | false | null | undefined,
  fn: string,
): string | null {
  if (value === undefined || value === null || value === false) return null;
  if (typeof value !== "string" || !MOUNT_HEADER_NAME.test(value)) {
    throw new TypeError(`${fn}: csrfHeader must be a header name or false`);
  }
  return value;
}

/**
 * `csrfHeader` where the API always checks one (the security UI's control
 * plane, which the idle timeout calls too): a header name, lower-cased, or
 * `fallback` when unset (or `null`). `false` is refused with the reason.
 *
 * @param fn The mount function or component, named in the error.
 * @param fallback The API's own header name.
 * @throws A `TypeError` for `false` or anything but a header name.
 */
export function requireMountCsrfHeader(
  value: string | false | null | undefined,
  fn: string,
  fallback: string,
): string {
  if (value === undefined || value === null) return fallback;
  if (value === false) {
    throw new TypeError(
      `${fn}: csrfHeader cannot be false: the security API checks a CSRF header on every change, so the UI always sends one`,
    );
  }
  if (typeof value !== "string" || !MOUNT_HEADER_NAME.test(value)) {
    throw new TypeError(`${fn}: csrfHeader must be a header name`);
  }
  return value.toLowerCase();
}
