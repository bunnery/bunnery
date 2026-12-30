/**
 * The contrast half of the `theme` option: the built-in palettes and the
 * WCAG AA check of a theme's colours over them. Its own module, so a mount
 * loads it only when it is given colours.
 */
import type { UiThemeOverrides } from "./themeColors";
import type { UiColorToken } from "./shared";
// No run-time import from `./themeColors`: the mount's entry module holds
// that one, and a value shared with this lazy chunk would move it into a
// chunk both load.
import { CONTRAST_PAIRS, contrastRatio } from "../contrast";

/** A complete palette: every token's colour. */
export type UiPalette = Readonly<Record<UiColorToken, string>>;

/**
 * The built-in palettes, as `tokens.css` defines them. Kept equal to that
 * file by `__tests__/kit/server/theme.test.ts`, which parses it.
 */
export const DEFAULT_PALETTES: {
  /** The light scheme's colours. */
  readonly light: UiPalette;
  /** The dark scheme's colours. */
  readonly dark: UiPalette;
} = {
  light: {
    bg: "#f6f7f9",
    surface: "#ffffff",
    surface2: "#f0f2f5",
    border: "#d9dde3",
    borderStrong: "#838c99",
    text: "#1b1f24",
    textMuted: "#5b6573",
    accent: "#2957c7",
    accentContrast: "#ffffff",
    focus: "#2957c7",
    danger: "#b42318",
    dangerContrast: "#ffffff",
    warningBg: "#fff4d6",
    warningText: "#7a4b00",
    infoBg: "#e3ecff",
    infoText: "#1f3f8f",
    successBg: "#ddf5e6",
    successText: "#13603a",
    dangerBg: "#fde5e3",
    dangerText: "#92211a",
    neutralBg: "#eceff3",
    neutralText: "#3b4450",
    stateWaiting: "#2f6fdb",
    stateDelayed: "#7a4fcf",
    stateActive: "#0f8a8a",
    stateCompleted: "#238a4a",
    stateFailed: "#d4541a",
    stateDead: "#b42318",
    stateWaitingChildren: "#7a6a1f",
  },
  dark: {
    bg: "#0f1216",
    surface: "#171b21",
    surface2: "#1e232b",
    border: "#2d343e",
    borderStrong: "#65717f",
    text: "#e6e9ee",
    textMuted: "#9aa4b2",
    accent: "#7ea2ff",
    accentContrast: "#0b1020",
    focus: "#7ea2ff",
    danger: "#ff7b70",
    dangerContrast: "#1a0806",
    warningBg: "#3a2c0a",
    warningText: "#ffd27a",
    infoBg: "#182646",
    infoText: "#b7caff",
    successBg: "#11301f",
    successText: "#8fe0ad",
    dangerBg: "#3d1512",
    dangerText: "#ffb4ad",
    neutralBg: "#242a33",
    neutralText: "#c9d0da",
    stateWaiting: "#6f9ef0",
    stateDelayed: "#b08cf0",
    stateActive: "#3cc4c4",
    stateCompleted: "#52c47f",
    stateFailed: "#f08a52",
    stateDead: "#ff7b70",
    stateWaitingChildren: "#cdb64a",
  },
};

/** The schemes a theme's object may set. */
const SCHEMES = ["light", "dark"] as const;

/**
 * The token a CSS custom property name is, when it is one: `surface-2` →
 * `surface2`, `border-strong` → `borderStrong` (the inverse of the tokens'
 * CSS names).
 */
function tokenOfCss(name: string): UiColorToken | undefined {
  const token = name.replace(/-([a-z\d])/g, (_, next: string) =>
    next.toUpperCase(),
  );
  return isPaletteToken(token) ? token : undefined;
}

/** Whether `token` names a colour of the palettes (each has every token). */
function isPaletteToken(token: string): token is UiColorToken {
  return Object.hasOwn(DEFAULT_PALETTES.light, token);
}

/**
 * The WCAG AA problems a theme's overrides make: each pair the UIs draw
 * ({@link CONTRAST_PAIRS}) that involves an overridden colour and falls
 * below its minimum, over the built-in palette with the overrides applied.
 * A pair of two built-in colours is never reported: the built-in palettes
 * pass (the contrast test).
 *
 * @returns One message per pair, e.g. `theme.light: accentContrast #ffffff
 *   on accent #8ab4f8 is 2.07:1, below 4.5:1 (primary buttons, accent badges)`.
 */
export function themeContrastProblems(
  colors: UiThemeOverrides,
  what = "theme",
): string[] {
  const problems: string[] = [];
  for (const scheme of SCHEMES) {
    const overrides = colors[scheme];
    if (Object.keys(overrides).length === 0) continue;
    // Each token's colour read through, rather than a merged copy of the
    // palette: a spread of the overrides gives a compiled build a shape per
    // theme. The overrides hold only colours that are set.
    const defaults = DEFAULT_PALETTES[scheme];
    const colour = (token: UiColorToken): string =>
      overrides[token] ?? defaults[token];
    for (const pair of CONTRAST_PAIRS) {
      const fg = tokenOfCss(pair.fg);
      const bg = tokenOfCss(pair.bg);
      if (fg === undefined || bg === undefined) continue;
      if (overrides[fg] === undefined && overrides[bg] === undefined) continue;
      const ratio = contrastRatio(colour(fg), colour(bg));
      if (ratio < pair.min) {
        problems.push(
          `${what}.${scheme}: ${fg} ${colour(fg)} on ${bg} ${colour(bg)} is ${ratio.toFixed(2)}:1, below ${pair.min}:1 (${pair.use})`,
        );
      }
    }
  }
  return problems;
}
