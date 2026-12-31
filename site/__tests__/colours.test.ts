/** Every colour pair the style sheet sets text in, read from its tokens, in both themes. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const sheet = await Bun.file(
  join(import.meta.dir, "../src/browser/site.css"),
).text();

/** Each token's light and dark value, with `var()` followed. */
function tokens(css: string) {
  const raw = new Map<string, string>();
  const root = css.slice(
    css.indexOf(":root {"),
    css.indexOf("}", css.indexOf(":root {")),
  );
  for (const [, name, value] of root.matchAll(/(--[\w-]+):([^;]+);/g))
    raw.set(name, value.trim());
  const resolve = (value: string, theme: 0 | 1): string => {
    const both = /^light-dark\((#\w+),\s*(#\w+)\)$/.exec(value);
    if (both) return both[1 + theme];
    const link = /^var\((--[\w-]+)\)$/.exec(value);
    if (link) return resolve(raw.get(link[1]) ?? "", theme);
    return value;
  };
  return (name: string, theme: 0 | 1) => {
    const value = resolve(raw.get(name) ?? "", theme);
    if (!/^#[\da-f]{6}$/i.test(value))
      throw new Error(`${name} is not a plain colour: ${value}`);
    return value;
  };
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** The WCAG contrast ratio of two colours. */
const ratio = (one: string, two: string) => {
  const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

/** Text on a ground, and the ratio it needs: 4.5 for text, 3 for a rule or a large numeral. */
const PAIRS: [text: string, ground: string, needs: number][] = [
  ...["--paper", "--surface", "--tint"].flatMap(
    (ground) =>
      [
        ["--ink", ground, 4.5],
        ["--soft", ground, 4.5],
        ["--link", ground, 4.5],
      ] as [string, string, number][],
  ),
  ["--ink", "--note", 4.5],
  ["--on-indigo", "--indigo", 4.5],
  ["--on-indigo-soft", "--indigo", 4.5],
  ["--signal", "--indigo", 4.5],
  ["--on-indigo", "--indigo-deep", 4.5],
  ["--on-indigo-soft", "--indigo-deep", 4.5],
  ["--indigo-deep", "--signal", 4.5],
  ["--indigo-deep", "--signal-hover", 4.5],
  ["--code-ink", "--code-bg", 4.5],
  ["--code-dim", "--code-bg", 4.5],
  ["--signal", "--code-bg", 4.5],
  ["--code-pass", "--code-bg", 4.5],
  ...[
    "keyword",
    "string",
    "function",
    "constant",
    "comment",
    "punctuation",
    "parameter",
    "link",
  ].map(
    (kind) =>
      [`--code-token-${kind}`, "--code-bg", 4.5] as [string, string, number],
  ),
  ["--accent", "--paper", 3],
  ["--focus", "--paper", 3],
  ["--line", "--paper", 1.15],
];

/** The pairs that fall short, as "text on ground, theme: ratio". */
function faint(css: string) {
  const colour = tokens(css);
  return PAIRS.flatMap(([text, ground, needs]) =>
    ([0, 1] as const).flatMap((theme) => {
      const found = ratio(colour(text, theme), colour(ground, theme));
      return found < needs
        ? [
            `${text} on ${ground}, ${theme ? "dark" : "light"}: ${found.toFixed(2)}`,
          ]
        : [];
    }),
  );
}

describe("colours", () => {
  test("every text colour can be read on its ground, in light and in dark", () => {
    expect(faint(sheet)).toEqual([]);
  });

  test("a faint colour is caught, in the theme it is faint in", () => {
    const planted = sheet.replace(
      /--soft: light-dark\([^)]*\)/,
      "--soft: light-dark(#4d5378, #3a3970)",
    );
    expect(planted).not.toBe(sheet);
    expect(faint(planted)).toEqual([
      expect.stringMatching(/^--soft on --paper, dark: /),
      expect.stringMatching(/^--soft on --surface, dark: /),
      expect.stringMatching(/^--soft on --tint, dark: /),
    ]);
  });

  test("the ratio is WCAG's", () => {
    expect(ratio("#000000", "#ffffff")).toBe(21);
    expect(ratio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});
