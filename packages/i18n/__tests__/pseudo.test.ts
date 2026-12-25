/** `@bunnery/i18n/pseudo`: the two test languages made from the English. */
import { describe, expect, it } from "bun:test";
import { PSEUDO_LOCALES, pseudoMessages } from "../lib/pseudo/index";

describe("pseudoMessages", () => {
  it("accents and lengthens en-XA, keeping arguments, plurals and tags", () => {
    expect(
      pseudoMessages(
        {
          "shop.title": "Shop",
          "shop.items":
            "{count, plural, one {# item} other {# items}} for <b>{name}</b>",
        },
        "en-XA",
      ),
    ).toEqual({
      "shop.title": "⟦Šĥöƥ ··⟧",
      "shop.items":
        "⟦{count, plural, one {# îţéɱ} other {# îţéɱš}} ƒöŕ <b>{name}</b> ·······⟧",
    });
  });

  it("mirrors ar-XB", () => {
    expect(pseudoMessages({ a: "Hi {name}" }, "ar-XB")).toEqual({
      a: "\u202EHi \u202C{name}",
    });
  });

  it("names its two locales and refuses another", () => {
    expect(PSEUDO_LOCALES).toEqual(["en-XA", "ar-XB"]);
    expect(() => pseudoMessages({}, "fr" as "en-XA")).toThrow(
      new TypeError("pseudoMessages: locale must be en-XA or ar-XB"),
    );
  });

  it("throws a SyntaxError for English that does not parse", () => {
    expect(() => pseudoMessages({ a: "{oops" }, "en-XA")).toThrow(SyntaxError);
  });
});
