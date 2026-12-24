/**
 * The pseudo-locales: `en-XA` accents, lengthens and brackets literal text;
 * `ar-XB` mirrors it; both keep every argument, plural, select and tag, so
 * the result parses to the same shape.
 */
import { describe, expect, it } from "bun:test";
import {
  messageShape,
  parseMessage,
} from "../../../lib/kit/browser/i18n/parse";
import {
  PSEUDO_CLOSE,
  PSEUDO_OPEN,
  pseudoCatalogue,
  pseudoMessage,
} from "../../../lib/kit/browser/i18n/pseudo";
import { createTranslator } from "../../../lib/kit/browser/i18n/translate";

const MESSAGES = [
  "Skip to content",
  "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  "Run <code>{command}</code> to fix it",
  "It''s '{'braced'}'",
  "{s, select, a {A} other {B}}",
];

/** A message's shape as plain data. */
function shapeOf(message: string) {
  const shape = messageShape(parseMessage(message));
  return { args: [...shape.args].sort(), tags: [...shape.tags].sort() };
}

describe("pseudoMessage", () => {
  it("en-XA: accented, longer, bracketed, same arguments and tags", () => {
    for (const message of MESSAGES) {
      const pseudo = pseudoMessage(message, "en-XA");
      expect(
        pseudo.startsWith(PSEUDO_OPEN) && pseudo.endsWith(PSEUDO_CLOSE),
      ).toBe(true);
      expect(shapeOf(pseudo)).toEqual(shapeOf(message));
    }
    const t = createTranslator({ locale: "en-XA" });
    const text = t.text("k", pseudoMessage("Skip to content", "en-XA"));
    expect(text).toMatch(/^⟦Šķîƥ ţö ċöñţéñţ ·+⟧$/);
    expect(text.length).toBeGreaterThanOrEqual(
      Math.ceil("Skip to content".length * 1.4),
    );
    expect(
      t.text("k", pseudoMessage(MESSAGES[1]!, "en-XA"), {
        count: 2,
        queue: "mail",
      }),
    ).toContain("2 ĵöƀš îñ mail");
  });

  it("ar-XB: literal runs mirrored, values untouched", () => {
    const t = createTranslator({ locale: "ar-XB" });
    const text = t.text("k", pseudoMessage("Hello {name}", "ar-XB"), {
      name: "Ada",
    });
    expect(text).toBe("\u202EHello \u202C\u2068Ada\u2069");
    expect(t.dir).toBe("rtl");
    for (const message of MESSAGES) {
      expect(shapeOf(pseudoMessage(message, "ar-XB"))).toEqual(
        shapeOf(message),
      );
    }
  });

  it("pseudoCatalogue converts every message", () => {
    expect(
      Object.keys(pseudoCatalogue({ a: "A", b: "B {x}" }, "en-XA")),
    ).toEqual(["a", "b"]);
  });
});
