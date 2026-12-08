/**
 * The idle screens follow the security UI's theme (PR-IT5): their rules
 * are in the page's stylesheet and in the mount stylesheet, scoped to the
 * mount root there; a custom theme's scoped copy sets the tokens they read;
 * and every colour pair they draw is one the theme's contrast check
 * (`CONTRAST_PAIRS`, `themeContrastProblems`) already judges, so a custom
 * theme that makes the warning or the lock unreadable is reported.
 */
import { describe, expect, it } from "bun:test";
import { noopLogger } from "@kingsleyweb/bun-common";
import { CONTRAST_PAIRS } from "../../../lib/kit/contrast";
import { themeContrastProblems } from "../../../lib/kit/theme";
import { DEFAULT_ENTRY } from "../../../lib/security/assets";
import {
  createSecurityUi,
  securityUiMountTags,
} from "../../../lib/security/securityUi";

/** The idle screens' stylesheet. */
const IDLE_CSS = await Bun.file(
  new URL("../../../app/kit/idle/idle.css", import.meta.url),
).text();

/** The UI, with a custom accent and danger text when `themed`. */
function ui(themed: boolean) {
  return createSecurityUi(
    {
      apiUrl: "/sec-api",
      basePath: "/security",
      dev: true,
      logger: noopLogger,
      ...(themed
        ? { theme: { light: { accent: "#6d28d9", dangerText: "#9f1239" } } }
        : {}),
    },
    { entry: DEFAULT_ENTRY },
  );
}

/** A stylesheet the UI's router serves, by its href. */
async function sheet(
  security: ReturnType<typeof ui>,
  href: string,
): Promise<string> {
  const response = await security.router.fetch(
    href.slice(security.basePath.length),
  );
  expect(response.status).toBe(200);
  return await response.text();
}

/** Every rule's prelude (its selector list, or an at-rule's), in order. */
function preludesOf(css: string): string[] {
  const out: string[] = [];
  let text = "";
  for (const char of css) {
    if (char === "{") {
      out.push(text.trim());
      text = "";
    } else if (char === "}" || char === ";") text = "";
    else text += char;
  }
  return out;
}

/** The idle screens' selectors that must reach each stylesheet. */
const SELECTORS = [".idle-warning[open]", ".idle-overlay", ".idle-card"];

describe("the idle screens' styles", () => {
  it("are in the page's own stylesheet", async () => {
    const security = ui(false);
    const page = await (await security.router.fetch("/")).text();
    const hrefs = [
      ...page.matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
    ].map((match) => match[1]!);
    const css = (
      await Promise.all(hrefs.map((href) => sheet(security, href)))
    ).join("\n");
    for (const selector of SELECTORS) expect(css).toContain(selector);
  });

  it("are in the mount stylesheet, every one scoped to the root", async () => {
    const security = ui(false);
    const tags = await securityUiMountTags(security);
    const css = (
      await Promise.all(
        tags.stylesheets.map((tag) => sheet(security, tag.href)),
      )
    ).join("\n");
    for (const selector of SELECTORS)
      expect(css).toContain(`[data-bun-ui="security"] ${selector}`);
    // No idle rule outside the root: every selector list naming one is scoped.
    const unscoped = preludesOf(css)
      .filter((prelude) => !prelude.startsWith("@"))
      .flatMap((prelude) => prelude.split(","))
      .map((selector) => selector.trim())
      .filter(
        (selector) =>
          selector.includes(".idle-") &&
          !selector.startsWith('[data-bun-ui="security"]') &&
          !/^(?:from|to|\d+%)$/.test(selector),
      );
    expect(unscoped).toEqual([]);
  });

  it("with a custom theme, its scoped copy sets the tokens they read on the root", async () => {
    const security = ui(true);
    const tags = await securityUiMountTags(security);
    const themed = await sheet(security, tags.stylesheets.at(-1)!.href);
    expect(tags.stylesheets.at(-1)!.href).toContain("theme-mount-");
    expect(themed).toContain('[data-bun-ui="security"]');
    expect(themed).toContain("--accent: #6d28d9");
    expect(themed).toContain("--danger-text: #9f1239");
    // Negative control: without a theme there is no copy.
    const plain = await securityUiMountTags(ui(false));
    expect(
      plain.stylesheets.some((tag) => tag.href.includes("theme-mount-")),
    ).toBe(false);
  });
});

/**
 * Every colour pair the idle screens draw: the popup and the lock's card
 * are `surface` (the kit dialog's background), the covered and lock
 * screens `bg`; the buttons are the kit's.
 */
const IDLE_PAIRS: readonly { fg: string; bg: string; where: string }[] = [
  {
    fg: "text",
    bg: "surface",
    where: "the countdown, the card's title and who",
  },
  {
    fg: "text-muted",
    bg: "surface",
    where: "the popup's message, the card's text",
  },
  {
    fg: "danger-text",
    bg: "surface",
    where: "the urgent countdown, a failed unlock",
  },
  { fg: "warning-text", bg: "surface", where: "the countdown's bar" },
  { fg: "danger", bg: "surface", where: "the urgent countdown's bar" },
  { fg: "text", bg: "bg", where: "the covered and signed-out screens" },
  { fg: "text-muted", bg: "bg", where: "the screens' muted text" },
  { fg: "accent-contrast", bg: "accent", where: "Stay signed in, Unlock" },
  { fg: "focus", bg: "surface", where: "the focus ring in the popup and card" },
];

/** The tokens idle.css paints text or lines with (backgrounds are the pairs' `bg`). */
function paintedTokens(css: string): Set<string> {
  const out = new Set<string>();
  for (const match of css.matchAll(
    /(?:^|[\s;{])(?:color|border(?:-(?:top|right|bottom|left))?(?:-color)?):[^;]*var\(--([a-z0-9-]+)\)/g,
  ))
    out.add(match[1]!);
  return out;
}

describe("the idle screens' contrast", () => {
  it("every colour idle.css paints with is in a pair listed here", () => {
    // `--border` outlines the lock's card: a decoration, which WCAG does
    // not ask to contrast (the card is told apart by its content).
    const listed = new Set([...IDLE_PAIRS.map((pair) => pair.fg), "border"]);
    expect(
      [...paintedTokens(IDLE_CSS)].filter((token) => !listed.has(token)),
    ).toEqual([]);
    // Negative control: a new colour in idle.css is caught.
    expect(
      paintedTokens(`${IDLE_CSS}\n.x { color: var(--info-text); }`).has(
        "info-text",
      ),
    ).toBe(true);
  });

  it("every pair is one the theme check already judges", () => {
    const judged = (fg: string, bg: string) =>
      CONTRAST_PAIRS.some((pair) => pair.fg === fg && pair.bg === bg);
    expect(IDLE_PAIRS.filter((pair) => !judged(pair.fg, pair.bg))).toEqual([]);
  });

  it("so a custom theme that makes the warning or the lock unreadable is reported", () => {
    const problems = themeContrastProblems({
      light: { dangerText: "#f4a0a0", textMuted: "#d8d8d8" },
      dark: {},
    });
    expect(
      problems.some(
        (line) => line.includes("dangerText") && line.includes("on surface"),
      ),
    ).toBe(true);
    expect(
      problems.some(
        (line) => line.includes("textMuted") && line.includes("on bg"),
      ),
    ).toBe(true);
    // The theme the Chrome test uses passes.
    expect(
      themeContrastProblems({
        light: { accent: "#6d28d9", dangerText: "#9f1239" },
        dark: {},
      }),
    ).toEqual([]);
  });
});
