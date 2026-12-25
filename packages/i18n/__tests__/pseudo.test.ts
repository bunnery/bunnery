/** `@bunnery/i18n/pseudo`: the two test languages made from the English. */
import { describe, expect, it } from "bun:test";
import { checkMessages, createI18n, defineMessages } from "../lib/index";
import { localeProblems } from "../lib/cli/check";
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

describe("pseudoMessages' plurals pass a translation's checks", () => {
  const SHOP = defineMessages("shop", {
    items: "{count, plural, one {# item} other {# items}}",
    place: "{count, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
    none: "{count, plural, =0 {No items} other {# items in <b>{name}</b>}}",
    nested:
      "{kind, select, box {{count, plural, one {# box} other {# boxes}}} other {stuff}}",
  });
  const english: Record<string, string> = Object.fromEntries(
    (["items", "place", "none", "nested"] as const).map((key) => [
      SHOP[key].key,
      SHOP[key].message,
    ]),
  );
  const COUNTS = [0, 1, 2, 3, 11];

  /** Each count's text of `key` in `locale`, its marks taken out. */
  function readings(
    locale: "en-XA" | "ar-XB",
    key: "items" | "place" | "none" | "nested",
  ): string[] {
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["en", locale],
      messages: { [locale]: pseudoMessages(english, locale) },
    });
    const text = i18n.forLocale(locale);
    return COUNTS.map((count) =>
      text
        .t(SHOP[key], { count, name: "Ada", kind: "box" } as never)
        .replaceAll(/[\u202E\u202C\u2068\u2069]/g, ""),
    );
  }

  for (const locale of ["en-XA", "ar-XB"] as const) {
    it(`${locale}: createI18n() and checkMessages() accept it`, () => {
      const messages = pseudoMessages(english, locale);
      expect(checkMessages([SHOP], { [locale]: messages })).toEqual([]);
      expect(
        localeProblems(locale, messages, new Map(Object.entries(english))),
      ).toEqual([]);
      expect(() =>
        createI18n({
          catalogues: [SHOP],
          locales: ["en", locale],
          messages: { [locale]: messages },
        }),
      ).not.toThrow();
    });
  }

  it("ar-XB: every Arabic category is written, the added ones copies of other", () => {
    expect(pseudoMessages({ k: english["shop.items"] }, "ar-XB")).toEqual({
      k: "{count, plural, zero {#\u202E items\u202C} one {#\u202E item\u202C} two {#\u202E items\u202C} few {#\u202E items\u202C} many {#\u202E items\u202C} other {#\u202E items\u202C}}",
    });
    // Arabic ordinals use only other: the English's branches are kept.
    expect(pseudoMessages({ k: english["shop.place"] }, "ar-XB").k).toBe(
      "{count, selectordinal, one {#\u202Est\u202C} two {#\u202End\u202C} few {#\u202Erd\u202C} other {#\u202Eth\u202C}}",
    );
  });

  it("ar-XB: reads each count from a branch the English wrote", () => {
    // 0 is Arabic zero, 2 two, 3 few, 11 many: each now a copy of other.
    expect(readings("ar-XB", "items")).toEqual([
      "0 items",
      "1 item",
      "2 items",
      "3 items",
      "11 items",
    ]);
    // Arabic's ordinal rules give every count other, as a translation's would.
    expect(readings("ar-XB", "place")).toEqual([
      "0th",
      "1th",
      "2th",
      "3th",
      "11th",
    ]);
    expect(readings("ar-XB", "none")).toEqual([
      "No items",
      "1 items in Ada",
      "2 items in Ada",
      "3 items in Ada",
      "11 items in Ada",
    ]);
    expect(readings("ar-XB", "nested")).toEqual([
      "0 boxes",
      "1 box",
      "2 boxes",
      "3 boxes",
      "11 boxes",
    ]);
  });

  it("en-XA: reads each count as English does, accented", () => {
    expect(readings("en-XA", "items")).toEqual([
      "⟦0 îţéɱš ·····⟧",
      "⟦1 îţéɱ ·····⟧",
      "⟦2 îţéɱš ·····⟧",
      "⟦3 îţéɱš ·····⟧",
      "⟦11 îţéɱš ·····⟧",
    ]);
    expect(readings("en-XA", "place")).toEqual([
      "⟦0ţĥ ····⟧",
      "⟦1šţ ····⟧",
      "⟦2ñď ····⟧",
      "⟦3ŕď ····⟧",
      "⟦11ţĥ ····⟧",
    ]);
    // The English has no one branch here: en-XA gains a copy of other.
    expect(pseudoMessages({ k: english["shop.none"] }, "en-XA").k).toContain(
      "=0 {Ñö îţéɱš} one {# îţéɱš îñ <b>{name}</b>} other",
    );
  });

  it("negative control: the English's branches alone are refused for ar-XB", () => {
    // What the transform gave before: the English's own branches, mirrored.
    const englishOnly = Object.fromEntries(
      Object.entries(english).map(([key, message]) => [
        key,
        `\u202E\u202C${message}`,
      ]),
    );
    expect(checkMessages([SHOP], { "ar-XB": englishOnly })).toEqual([
      'messages["ar-XB"]["shop.items"]: {count, plural} has no "zero", "two", "few", "many" branch, which ar-XB uses',
      'messages["ar-XB"]["shop.nested"]: {count, plural} has no "zero", "two", "few", "many" branch, which ar-XB uses',
    ]);
    expect(() =>
      createI18n({
        catalogues: [SHOP],
        locales: ["en", "ar-XB"],
        messages: { "ar-XB": englishOnly },
      }),
    ).toThrow('{count, plural} has no "zero", "two", "few", "many" branch');
  });
});
