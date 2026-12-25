/**
 * A mount's colours: the object form of its `theme`, applied as custom
 * properties on the UI's own root (`<div data-bun-ui>`), never on the host's
 * page. Set from script on the element (`element.style`), which a page's
 * CSP allows where it refuses inline `<style>`; inline, they outrank the
 * mount stylesheet's own tokens in either scheme.
 *
 * The scheme in effect decides which colours are set: the root's
 * `data-theme` when there is one (the `theme`'s `mode`, or the UI's own
 * toggle), else the reader's `prefers-color-scheme`. Both are followed while
 * the colours are applied.
 */
import type { UiColorToken } from "../../lib/kit/browser/shared.ts";
import type { UiThemeOverrides } from "../../lib/kit/browser/themeColors.ts";
import {
  cssTokenName,
  UI_COLOR_TOKENS,
} from "../../lib/kit/browser/themeColors.ts";

/** Each token's custom property, `--accent-contrast`, in token order. */
const PROPERTIES: readonly (readonly [UiColorToken, string])[] =
  UI_COLOR_TOKENS.map((token) => [token, `--${cssTokenName(token)}`]);

/** The media query of the reader's dark preference. */
const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * Applies `colors` to `root` for the scheme in effect, and keeps them in
 * step with it until the returned function is called, which removes them.
 * Without colours, nothing is set and nothing is followed.
 */
export function followThemeColors(
  root: HTMLElement,
  colors: UiThemeOverrides | undefined,
): () => void {
  if (colors === undefined) return () => {};
  const view = root.ownerDocument.defaultView;
  const media = view?.matchMedia?.(DARK_QUERY);
  const apply = () => {
    const forced = root.dataset.theme;
    const dark =
      forced === "dark" || (forced !== "light" && media?.matches === true);
    const scheme = dark ? colors.dark : colors.light;
    for (const [token, property] of PROPERTIES) {
      const colour = scheme[token];
      if (colour === undefined) root.style.removeProperty(property);
      else root.style.setProperty(property, colour);
    }
  };
  apply();
  const observer =
    view?.MutationObserver === undefined
      ? undefined
      : new view.MutationObserver(apply);
  observer?.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  media?.addEventListener?.("change", apply);
  return () => {
    observer?.disconnect();
    media?.removeEventListener?.("change", apply);
    for (const [, property] of PROPERTIES) root.style.removeProperty(property);
  };
}

/**
 * Warns in the console about each pair of `colors` below WCAG AA contrast,
 * as the server functions log at start-up, each message after `prefix`.
 * The check and the built-in palettes it compares against load on demand,
 * a chunk of their own, so a mount without colours never carries them; the
 * returned promise settles once the warnings are written.
 */
export async function warnThemeContrast(
  colors: UiThemeOverrides | undefined,
  prefix: string,
): Promise<void> {
  if (colors === undefined) return;
  const { themeContrastProblems } =
    await import("../../lib/kit/browser/themeContrast.ts");
  for (const problem of themeContrastProblems(colors)) {
    // A mount has no logger: the console is where a host's developer looks.
    // eslint-disable-next-line no-console
    console.warn(`${prefix}: ${problem}`);
  }
}
