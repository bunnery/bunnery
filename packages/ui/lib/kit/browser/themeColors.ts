/**
 * The colour half of the `theme` option, shared by the servers and the
 * mounts: the tokens and the option's check. Pure, with no DOM and no server
 * module, so a mount can check a theme in the browser as the server does at
 * start-up. The contrast check is `./themeContrast.ts`, which a mount loads
 * only when it is given colours.
 */
import type { ConfigFail } from "./mountPath";
import type { MountTheme } from "./mount";
import type {
  UiColorToken,
  UiTheme,
  UiThemeColors,
  UiThemeInput,
} from "./shared";

/** Every colour token, in `tokens.css`'s order. */
export const UI_COLOR_TOKENS: readonly UiColorToken[] = [
  "bg",
  "surface",
  "surface2",
  "border",
  "borderStrong",
  "text",
  "textMuted",
  "accent",
  "accentContrast",
  "focus",
  "danger",
  "dangerContrast",
  "warningBg",
  "warningText",
  "infoBg",
  "infoText",
  "successBg",
  "successText",
  "dangerBg",
  "dangerText",
  "neutralBg",
  "neutralText",
  "stateWaiting",
  "stateDelayed",
  "stateActive",
  "stateCompleted",
  "stateFailed",
  "stateDead",
  "stateWaitingChildren",
];

/** A token's CSS custom property name, without `--`: `surface2` → `surface-2`. */
export function cssTokenName(token: UiColorToken): string {
  return token
    .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    .replace(/\d+/g, (digits) => `-${digits}`);
}

/** The only colour syntax a theme takes: checkable, and nothing else can reach the CSS. */
const HEX_COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

/** The schemes a theme's object may set. */
export const SCHEMES = ["light", "dark"] as const;

/** A theme's overrides, checked: each scheme's colours, lowercased. */
export interface UiThemeOverrides {
  /** The light scheme's overrides (possibly none). */
  readonly light: UiThemeColors;
  /** The dark scheme's overrides (possibly none). */
  readonly dark: UiThemeColors;
}

/** The `theme` option, checked. */
export interface ResolvedUiTheme {
  /** The scheme the UI starts in. */
  readonly mode: UiTheme;
  /** The colour overrides; `undefined` when the option sets none. */
  readonly colors: UiThemeOverrides | undefined;
  /** The `font-family` list for the UI's text; absent for the built-in system stack. */
  readonly font?: string;
  /** The corner radius in CSS pixels; absent for the built-in 8. */
  readonly radius?: number;
}

/**
 * A `font-family` list a theme may give: names, quoted or not, separated by
 * commas. No other character can reach the CSS.
 */
const FONT_FAMILY = /^[\p{L}\p{N} ,'"._-]+$/u;

/** The longest `font-family` list a theme takes. */
const FONT_MAX = 200;

/** The largest corner radius a theme takes, in CSS pixels. */
const RADIUS_MAX = 32;

/** Whether `value` is a `font-family` list a theme takes. */
function isFontFamily(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const font = value.trim();
  if (font === "" || font.length > FONT_MAX || !FONT_FAMILY.test(font))
    return false;
  // Each quote closed, and no empty name between commas.
  if ((font.match(/"/g)?.length ?? 0) % 2 !== 0) return false;
  if ((font.match(/'/g)?.length ?? 0) % 2 !== 0) return false;
  return font.split(",").every((name) => name.trim() !== "");
}

/** The schemes a served page's `theme` names. */
const PAGE_MODES: readonly UiTheme[] = ["system", "light", "dark"];

/** The schemes a mount's `theme` names: the page's, and the host's. */
const MOUNT_MODES: readonly (UiTheme | "inherit")[] = [
  "inherit",
  ...PAGE_MODES,
];

/** Whether `value` is a plain object. */
function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `key` is one of {@link UI_COLOR_TOKENS}. */
function isColorToken(key: string): key is UiColorToken {
  return UI_COLOR_TOKENS.some((token) => token === key);
}

/** `"a", "b" or "c"`, or with `and` as the last separator `"a", "b", "c"`. */
function quoted(modes: readonly string[], last: string): string {
  const all = modes.map((mode) => `"${mode}"`);
  return `${all.slice(0, -1).join(", ")}${last}${all[all.length - 1]}`;
}

/**
 * {@link resolveThemeInput}'s check, for the schemes `modes` (the first the
 * default); with `shape`, the object also takes `font` and `radius` (a served
 * page's theme stylesheet sets them; a mount's colours do not).
 */
function checkTheme<Mode extends string>(
  value: UiThemeInput | MountTheme | undefined,
  fail: ConfigFail,
  what: string,
  modes: readonly Mode[],
  shape = false,
): {
  mode: Mode;
  colors: UiThemeOverrides | undefined;
  font?: string;
  radius?: number;
} {
  const keys = shape
    ? ["mode", "light", "dark", "font", "radius"]
    : ["mode", "light", "dark"];
  const isMode = (candidate: unknown): candidate is Mode =>
    modes.some((mode) => mode === candidate);
  if (value === undefined) return { mode: modes[0], colors: undefined };
  if (isMode(value)) return { mode: value, colors: undefined };
  if (!isRecord(value)) {
    throw fail(
      `${what} must be ${quoted(modes, ", ")} or { ${keys.map((key) => `${key}?`).join(", ")} }`,
      { value },
    );
  }
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length > 0) {
    throw fail(
      `${what}: unknown key${unknown.length === 1 ? "" : "s"} ${unknown.map((key) => `"${key}"`).join(", ")} (known: ${keys.join(", ")})`,
      { keys: unknown },
    );
  }
  const given = {
    mode: "mode" in value ? value.mode : undefined,
    light: "light" in value ? value.light : undefined,
    dark: "dark" in value ? value.dark : undefined,
    font: "font" in value ? value.font : undefined,
    radius: "radius" in value ? value.radius : undefined,
  };
  const mode = given.mode ?? modes[0];
  if (!isMode(mode)) {
    throw fail(`${what}.mode must be ${quoted(modes, " or ")}`, {
      value: given.mode,
    });
  }
  const colors: Record<"light" | "dark", UiThemeColors> = {
    light: {},
    dark: {},
  };
  for (const scheme of SCHEMES) {
    const tokens = given[scheme];
    if (tokens === undefined) continue;
    if (!isRecord(tokens)) {
      throw fail(
        `${what}.${scheme} must be an object of colour tokens (e.g. { accent: "#2957c7" })`,
        { value: tokens },
      );
    }
    const out: Partial<Record<UiColorToken, string>> = {};
    for (const [key, colour] of Object.entries(tokens)) {
      if (!isColorToken(key)) {
        throw fail(
          `${what}.${scheme}.${key} is not a colour token (known: ${UI_COLOR_TOKENS.join(", ")})`,
          { key },
        );
      }
      if (typeof colour !== "string" || !HEX_COLOUR.test(colour)) {
        throw fail(
          `${what}.${scheme}.${key} must be a colour as "#rgb" or "#rrggbb"`,
          { value: colour },
        );
      }
      out[key] = colour.toLowerCase();
    }
    colors[scheme] = out;
  }
  const none =
    Object.keys(colors.light).length === 0 &&
    Object.keys(colors.dark).length === 0;
  const resolved: {
    mode: Mode;
    colors: UiThemeOverrides | undefined;
    font?: string;
    radius?: number;
  } = { mode, colors: none ? undefined : colors };
  if (given.font !== undefined) {
    if (!isFontFamily(given.font)) {
      throw fail(
        `${what}.font must be a CSS font-family list: names, quoted or not, separated by commas (e.g. "Inter", system-ui, sans-serif)`,
        { value: given.font },
      );
    }
    resolved.font = given.font.trim();
  }
  if (given.radius !== undefined) {
    const { radius } = given;
    if (
      typeof radius !== "number" ||
      !Number.isInteger(radius) ||
      radius < 0 ||
      radius > RADIUS_MAX
    ) {
      throw fail(
        `${what}.radius must be a whole number of CSS pixels from 0 to ${RADIUS_MAX}`,
        { value: radius },
      );
    }
    resolved.radius = radius;
  }
  return resolved;
}

/**
 * Checks the `theme` option: a scheme (`"system"`, the default, `"light"`,
 * `"dark"`), or `{ mode?, light?, dark?, font?, radius? }` whose colour
 * maps name tokens ({@link UI_COLOR_TOKENS}) and give `#rgb` or `#rrggbb`,
 * with a `font-family` list and a corner radius in pixels. Throws the
 * caller's error ({@link ConfigFail}) naming what is wrong.
 *
 * @param value The option as passed.
 * @param fail The UI's error factory.
 * @param what The option's name in messages. Default: `"theme"`.
 */
export function resolveThemeInput(
  value: UiThemeInput | undefined,
  fail: ConfigFail,
  what = "theme",
): ResolvedUiTheme {
  return checkTheme(value, fail, what, PAGE_MODES, true);
}

/** A mount's `theme`, checked. */
export interface ResolvedMountTheme {
  /** The scheme it names; `"inherit"` follows the host. */
  readonly mode: UiTheme | "inherit";
  /** The colour overrides; `undefined` when it sets none. */
  readonly colors: UiThemeOverrides | undefined;
}

/**
 * Checks a mount's or an embed's `theme`: {@link resolveThemeInput}'s forms
 * with `"inherit"` (the default) as one more scheme, in the string form and
 * as the object's `mode`.
 */
export function resolveMountThemeInput(
  value: MountTheme | undefined,
  fail: ConfigFail,
  what = "theme",
): ResolvedMountTheme {
  return checkTheme(value, fail, what, MOUNT_MODES);
}
