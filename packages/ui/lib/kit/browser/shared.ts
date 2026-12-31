/**
 * What every UI of the package shares and a browser may import: no runtime
 * import, no domain package. The root entry (`@bunnery/ui`) and each
 * UI's `/<ui>/browser` entry re-export from here.
 */

/** Colour scheme a UI starts in. `"system"` follows `prefers-color-scheme`. */
export type UiTheme = "system" | "light" | "dark";

/**
 * A colour every UI draws with, by name: the CSS custom properties of the
 * kit's `tokens.css`, camelCased (`--surface-2` is `surface2`,
 * `--state-waiting-children` is `stateWaitingChildren`).
 */
export type UiColorToken =
  | "bg"
  | "surface"
  | "surface2"
  | "border"
  | "borderStrong"
  | "text"
  | "textMuted"
  | "accent"
  | "accentContrast"
  | "focus"
  | "danger"
  | "dangerContrast"
  | "warningBg"
  | "warningText"
  | "infoBg"
  | "infoText"
  | "successBg"
  | "successText"
  | "dangerBg"
  | "dangerText"
  | "neutralBg"
  | "neutralText"
  | "stateWaiting"
  | "stateDelayed"
  | "stateActive"
  | "stateCompleted"
  | "stateFailed"
  | "stateDead"
  | "stateWaitingChildren";

/**
 * Colours for one scheme: any of the tokens, each `#rgb` or `#rrggbb`. A
 * token left out keeps the built-in colour.
 */
export type UiThemeColors = Partial<Record<UiColorToken, string>>;

/**
 * A custom colour theme: the `theme` option's object form (`jobsUi()`,
 * `docsUi()`, @bunnery/common's `docsRouter` `"self-hosted"` viewer).
 */
export interface UiThemeOptions {
  /** The scheme the UI starts in, as the string form of `theme`. Default: `"system"`. */
  mode?: UiTheme;
  /** Colours for the light scheme. Default: the built-in ones. */
  light?: UiThemeColors;
  /** Colours for the dark scheme (the OS's preference, or the toggle). Default: the built-in ones. */
  dark?: UiThemeColors;
  /**
   * The text's `font-family` list, e.g. `'"Inter", system-ui, sans-serif'`:
   * names, quoted or not, separated by commas. A web font must be served from
   * the app's own origin, the only one the CSP loads fonts from. Default: the
   * system stack.
   */
  font?: string;
  /**
   * The corner radius of cards, fields and buttons, in whole CSS pixels from
   * 0 to 32; small controls take half of it. Default: 8.
   */
  radius?: number;
}

/**
 * The `theme` option: a scheme (`"system"`, `"light"`, `"dark"`), or a
 * {@link UiThemeOptions} object that also sets colours.
 */
export type UiThemeInput = UiTheme | UiThemeOptions;

/**
 * Where a UI's content sits on a screen wider than its width cap. `"left"`
 * was the only placement before the `layout` option (#785).
 */
export type UiAlign = "left" | "center" | "right";

/**
 * What the `layout` option's `align` moves: `"content"` keeps the side nav at
 * the window's edge and places the screen in the space beside it; `"page"`
 * places the side nav and the screen as one block, the header's items
 * following it. A UI without a side nav (the docs viewer) looks the same
 * either way.
 */
export type UiLayoutScope = "content" | "page";

/**
 * How tightly tables and lists are set: `"compact"` rows are 32 px tall,
 * `"comfortable"` ones 40 px.
 */
export type UiDensity = "compact" | "comfortable";

/**
 * The `layout` option (`jobsUi()`, `securityUi()`, `docsUi()`, @bunnery/common's `docsRouter`
 * `"self-hosted"` viewer): where the content sits on a wide screen. Every
 * field is optional.
 */
export interface UiLayoutOptions {
  /** Where the content sits on a screen wider than `maxWidth`. Default: `"center"`. */
  align?: UiAlign;
  /** What `align` moves. Default: `"content"`. */
  scope?: UiLayoutScope;
  /**
   * The content's width cap in CSS pixels: an integer of at least
   * {@link MIN_UI_MAX_WIDTH}. Default: {@link DEFAULT_UI_LAYOUT}'s, 1400.
   */
  maxWidth?: number;
  /** How tightly tables and lists are set: 32 px rows or 40 px. Default: `"compact"`. */
  density?: UiDensity;
}

/** {@link UiLayoutOptions} once checked: every field set. Part of each UI's browser config. */
export interface UiLayout {
  /** Where the content sits on a screen wider than `maxWidth`. */
  align: UiAlign;
  /** What `align` moves. */
  scope: UiLayoutScope;
  /** The content's width cap in CSS pixels. */
  maxWidth: number;
  /** How tightly tables and lists are set. */
  density: UiDensity;
}

/** The layout a UI has when the `layout` option is unset, or a field of it is. */
export const DEFAULT_UI_LAYOUT: Readonly<UiLayout> = Object.freeze({
  align: "center",
  scope: "content",
  maxWidth: 1400,
  density: "compact",
});

/** The narrowest `maxWidth` the `layout` option takes, in CSS pixels: a small phone's width. */
export const MIN_UI_MAX_WIDTH = 320;

/**
 * Whether a value read back from a page's config is a {@link UiLayout}: what
 * each UI's app checks before applying it (`app/kit/layout.ts`).
 */
export function isUiLayout(value: unknown): value is UiLayout {
  if (
    typeof value !== "object" ||
    value === null ||
    !("align" in value) ||
    !("scope" in value) ||
    !("maxWidth" in value) ||
    !("density" in value)
  ) {
    return false;
  }
  return (
    (value.align === "left" ||
      value.align === "center" ||
      value.align === "right") &&
    (value.scope === "content" || value.scope === "page") &&
    typeof value.maxWidth === "number" &&
    Number.isInteger(value.maxWidth) &&
    value.maxWidth >= MIN_UI_MAX_WIDTH &&
    (value.density === "compact" || value.density === "comfortable")
  );
}

/**
 * The app's brand, the `brand` option every UI takes (its server function,
 * mount and embed, and the idle timeout). With the shell's header (`shell`
 * `"full"` or `"tabs"`) the logo and name come before the UI's title, the
 * logo linking to `homeUrl`; the page's `<title>` ends with the name
 * (`"Jobs · Acme"`). With `shell: "none"` nothing is drawn: the host's frame
 * carries its own brand. Brand colours go through `theme`.
 */
export interface UiBrand {
  /** The app's name: after the page title, and the logo's text alternative. Must be a non-empty string. */
  name: string;
  /**
   * The logo: a path on the UI's origin (`"/brand/logo.svg"`) or a
   * `data:image/svg+xml` URL, which the pages' CSP allows. Default: the
   * name alone.
   */
  logo?: string;
  /** The logo on a dark background, in the same forms as `logo`. Default: `logo`. */
  logoDark?: string;
  /** Where the logo and name link: a path or an absolute `http(s)` URL. Default: no link. */
  homeUrl?: string;
}

/**
 * What a UI's `authorize` answers, the same in every UI (and as the
 * @bunnery/jobs API's own): `true` or `false`, or `{ allow: true }` /
 * `{ allow: false, status?: 401 | 403, reason? }`. A denial is a 401 only
 * when `status` is exactly `401`; `false` and any other denial are a 403.
 * `reason` is shown to the caller: never put a secret in it.
 */
export type UiAuthorizeResult =
  | boolean
  | {
      /** Whether the request may load the UI. */
      allow: boolean;
      /** A denial's status: `401` when the caller is not signed in, `403` (the default) when they may not. */
      status?: 401 | 403;
      /** Why it was denied, safe to show the caller. */
      reason?: string;
    };

/** `Cache-Control` for hashed bundle files: their name changes with their content. */
export const ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
