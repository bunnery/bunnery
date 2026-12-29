/**
 * `createI18n()` with static messages: the checks when it is made, the
 * locales offered, negotiation, one `LocaleText` per locale, the layers a
 * message is looked up along, and `t`/`rich` by entry and by key.
 */
import { describe, expect, it } from "bun:test";
import { checkMessages, createI18n, defineMessages } from "../lib/index";
import { internalsOf } from "../lib/internals";

const CHECKOUT = defineMessages("checkout", {
  /** The line under the basket. */
  total: "Total: {amount, number}",
  items: "{count, plural, one {# item} other {# items}}",
  terms: "Read the <link>terms</link>, {name}.",
  hello: "Hello",
});

const FR = {
  "checkout.total": "Total : {amount, number}",
  "checkout.items": "{count, plural, one {# article} other {# articles}}",
};

describe("createI18n", () => {
  it("offers English, the fallback and each locale of messages by default", () => {
    const i18n = createI18n({
      catalogues: [CHECKOUT],
      messages: { fr: FR, "pt-br": { "checkout.hello": "Olá" } },
    });
    expect(internalsOf(i18n)!.locales).toEqual(["en", "fr", "pt-BR"]);
    expect(internalsOf(i18n)!.fallbackLocale).toBe("en");
  });

  it("adds English and the fallback to locales given", () => {
    const i18n = createI18n({ locales: ["de", "fr"], fallbackLocale: "fr" });
    expect(internalsOf(i18n)!.locales).toEqual(["de", "fr", "en"]);
  });

  it("negotiates: a stored choice when offered, then Accept-Language, then the fallback", () => {
    const i18n = createI18n({ locales: ["en", "fr", "de"] });
    expect(i18n.negotiate("de-CH, fr;q=0.8")).toBe("de");
    expect(i18n.negotiate("de, fr", { stored: "fr" })).toBe("fr");
    expect(i18n.negotiate("de", { stored: "it" })).toBe("de");
    expect(i18n.negotiate("ja, *")).toBe("en");
    expect(i18n.negotiate(null)).toBe("en");
    expect(i18n.negotiate("")).toBe("en");
  });

  it("gives one LocaleText per locale, whatever it was asked by", () => {
    const i18n = createI18n({ catalogues: [CHECKOUT], messages: { fr: FR } });
    const fr = i18n.forLocale("fr");
    expect(i18n.forLocale("fr")).toBe(fr);
    expect(i18n.forLocale("fr-CA")).toBe(fr);
    expect(i18n.forLocale("FR")).toBe(fr);
    expect(i18n.forLocale("ja")).toBe(i18n.forLocale("en"));
    expect(i18n.forLocale("not a tag")).toBe(i18n.forLocale("en"));
    expect(fr.locale).toBe("fr");
    expect(fr.dir).toBe("ltr");
    // Its functions are made once, and work unbound.
    const { t } = fr;
    expect(fr.t).toBe(t);
    expect(t(CHECKOUT.items, { count: 3 })).toBe("3 articles");
  });

  it("formats by entry and by key, the English where a locale has nothing", () => {
    const fr = createI18n({
      catalogues: [CHECKOUT],
      messages: { fr: FR },
    }).forLocale("fr");
    const number = new Intl.NumberFormat("fr").format(1234.5);
    expect(fr.t(CHECKOUT.total, { amount: 1234.5 })).toBe(`Total : ${number}`);
    expect(fr.t("checkout.items", { count: 1 })).toBe("1 article");
    expect(fr.t(CHECKOUT.hello)).toBe("Hello");
    // A key no catalogue has is shown as itself.
    expect(fr.t("checkout.nothing")).toBe("checkout.nothing");
    expect(fr.format.number(1234.5)).toBe(number);
  });

  it("looks a key up along pt-BR, pt, the fallback and English, and lets English be pinned", () => {
    const i18n = createI18n({
      catalogues: [CHECKOUT],
      locales: ["pt-BR", "pt", "fr"],
      fallbackLocale: "fr",
      messages: {
        pt: { "checkout.hello": "Olá" },
        fr: FR,
        en: { "checkout.terms": "See the <link>terms</link>, {name}." },
      },
    });
    const br = i18n.forLocale("pt-BR");
    expect(br.t(CHECKOUT.hello)).toBe("Olá");
    expect(br.t(CHECKOUT.items, { count: 2 })).toBe("2 articles");
    expect(br.t(CHECKOUT.terms, { name: "Ada" })).toBe("See the terms, Ada.");
  });

  it("renders a rich message's tags by the functions of their names", () => {
    const en = createI18n({ catalogues: [CHECKOUT] }).forLocale("en");
    const parts = en.rich(CHECKOUT.terms, {
      name: "Ada",
      link: (children) => ({ a: children }),
    });
    expect(parts).toEqual(["Read the ", { a: ["terms"] }, ", Ada."]);
  });

  it("types a rich message's result from its renderers", () => {
    const en = createI18n({ catalogues: [CHECKOUT] }).forLocale("en");
    const markdown = (words: readonly string[]): string =>
      `[${words.join("")}](/terms)`;
    // string[], inferred from the renderer, with no annotation on the result
    // (one would infer it from the annotation). Adjacent text is joined.
    const parts = en.rich(CHECKOUT.terms, { name: "Ada", link: markdown });
    expect(parts.map((part) => part.length)).toEqual([9, 21]);
  });

  it("isolates a value in a right-to-left locale", () => {
    const ar = createI18n({
      catalogues: [CHECKOUT],
      messages: {
        ar: { "checkout.terms": "اقرأ <link>الشروط</link> يا {name}" },
      },
    }).forLocale("ar");
    expect(ar.dir).toBe("rtl");
    expect(ar.t(CHECKOUT.terms, { name: "Ada" })).toBe(
      "اقرأ الشروط يا \u2068Ada\u2069",
    );
  });

  it("reads a locale's JSON text", () => {
    const fr = createI18n({
      catalogues: [CHECKOUT],
      messages: { fr: JSON.stringify(FR) },
    }).forLocale("fr");
    expect(fr.t(CHECKOUT.items, { count: 2 })).toBe("2 articles");
  });

  it("refuses unusable messages, naming the locale and the key", () => {
    const make = (messages: Record<string, unknown>) => () =>
      createI18n({
        catalogues: [CHECKOUT],
        messages: messages as Record<string, Record<string, string>>,
      });
    expect(make({ fr: { "checkout.total": "Total : {montant}" } })).toThrow(
      'createI18n: messages["fr"]["checkout.total"]: {montant} is not an argument of this message (it takes {amount})',
    );
    expect(make({ fr: { "checkout.nope": "x" } })).toThrow(
      'createI18n: messages["fr"]["checkout.nope"]: there is no message with this key',
    );
    expect(make({ fr: "{not json" })).toThrow(
      /^createI18n: messages\["fr"\] is not JSON/,
    );
    expect(
      make({
        pl: {
          "checkout.items": "{count, plural, one {# rzecz} other {# rzeczy}}",
        },
      }),
    ).toThrow('has no "few", "many" branch, which pl uses');
    expect(make({ "not a tag!": {} })).toThrow("is not a BCP 47 language tag");
  });

  it("refuses malformed options", () => {
    expect(() => createI18n({ fallbackLocale: "??" })).toThrow(
      "createI18n: fallbackLocale must be a BCP 47 language tag",
    );
    expect(() => createI18n({ locales: [] })).toThrow(
      "createI18n: locales must be a non-empty array of language tags",
    );
    expect(() => createI18n({ locales: ["fr", "x y"] })).toThrow(
      'createI18n: each of locales must be a BCP 47 language tag ("x y" is not)',
    );
    expect(() =>
      createI18n({
        catalogues: [CHECKOUT, defineMessages("checkout", { hello: "Hi" })],
      }),
    ).toThrow('createI18n: two catalogues have the key "checkout.hello"');
    expect(() =>
      createI18n({ catalogues: [defineMessages("bad", { x: "{oops" })] }),
    ).toThrow('createI18n: the English of "bad.x" does not parse');
    expect(() => createI18n({ messages: "fr" as never })).toThrow(
      "createI18n: messages must be an object of locales",
    );
  });

  it("checks shape and ICU only without catalogues", () => {
    expect(
      createI18n({ messages: { fr: { anything: "Bonjour {nom}" } } })
        .forLocale("fr")
        .t("anything"),
    ).toBe("anything");
  });
});

describe("checkMessages", () => {
  it("returns every problem the instance would refuse, as sentences", () => {
    expect(checkMessages([CHECKOUT], { fr: FR })).toEqual([]);
    expect(
      checkMessages([CHECKOUT], {
        fr: { "checkout.total": "Total : {montant}", "checkout.x": "x" },
        de: "{",
      }),
    ).toEqual([
      expect.stringMatching(/^messages\["de"\] is not JSON/),
      'messages["fr"]["checkout.total"]: {montant} is not an argument of this message (it takes {amount})',
      'messages["fr"]["checkout.x"]: there is no message with this key',
    ]);
  });
});

describe("defineMessages", () => {
  it("gives each key its entry, with its full key and English", () => {
    expect(CHECKOUT.items).toEqual({
      key: "checkout.items",
      message: "{count, plural, one {# item} other {# items}}",
    });
    expect(CHECKOUT.namespace).toBe("checkout");
    expect(Object.isFrozen(CHECKOUT) && Object.isFrozen(CHECKOUT.items)).toBe(
      true,
    );
  });

  it("refuses the keys the catalogue keeps for itself, and malformed names", () => {
    expect(() => defineMessages("a", { messages: "x" })).toThrow(
      'defineMessages("a"): "messages" is a name the catalogue keeps for itself; choose another key',
    );
    expect(() => defineMessages("A.b", { x: "y" })).toThrow(
      'defineMessages: "A.b" is not a namespace like "checkout" or "jobs.runners"',
    );
    expect(() => defineMessages("a", { "x-y": "y" })).toThrow(
      'defineMessages("a"): "x-y" is not a key like "killRequested"',
    );
  });
});
