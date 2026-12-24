/**
 * Locales: canonical tags, `Accept-Language` (weights, `*`, invalid tags,
 * the caps), RFC 4647 lookup by truncation, the lookup chain, and the
 * writing direction with its fallback list.
 */
import { describe, expect, it } from "bun:test";
import {
  canonicalLocale,
  localeChain,
  localeDirection,
  lookupLocale,
  MAX_ACCEPT_LANGUAGE_TAGS,
  parseAcceptLanguage,
  truncations,
} from "../../../lib/kit/browser/i18n/locale";

describe("canonicalLocale", () => {
  it("canonicalises a tag and refuses what is not one", () => {
    expect(canonicalLocale("pt-br")).toBe("pt-BR");
    expect(canonicalLocale("EN")).toBe("en");
    expect(canonicalLocale("en-xa")).toBe("en-XA");
    expect(canonicalLocale("zh-hant-tw")).toBe("zh-Hant-TW");
    for (const bad of [
      "",
      "not a tag",
      "x",
      42,
      null,
      undefined,
      "a".repeat(70),
    ]) {
      expect(canonicalLocale(bad)).toBeUndefined();
    }
  });
});

describe("parseAcceptLanguage", () => {
  it("orders by weight, keeping the header's order among equals", () => {
    expect(parseAcceptLanguage("fr;q=0.9, en;q=0.8, de")).toEqual([
      "de",
      "fr",
      "en",
    ]);
    expect(parseAcceptLanguage("en-GB,en;q=0.9,fr;q=0.9")).toEqual([
      "en-GB",
      "en",
      "fr",
    ]);
  });

  it("leaves out *, weights below 0.1, bad weights and invalid tags", () => {
    expect(parseAcceptLanguage("*, fr;q=0.05, de;q=x, !!, es;q=0.1")).toEqual([
      "es",
    ]);
    expect(parseAcceptLanguage("")).toEqual([]);
    expect(parseAcceptLanguage(null)).toEqual([]);
  });

  it("keeps at most a handful of tags from a bounded prefix", () => {
    const header = Array.from(
      { length: 50 },
      (_, i) =>
        `x${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`,
    ).join(",");
    expect(parseAcceptLanguage(header)).toHaveLength(MAX_ACCEPT_LANGUAGE_TAGS);
    expect(parseAcceptLanguage(`${" ".repeat(600)}fr`)).toEqual([]);
  });
});

describe("lookup", () => {
  it("truncates a tag subtag by subtag", () => {
    expect(truncations("zh-Hant-TW")).toEqual(["zh-Hant-TW", "zh-Hant", "zh"]);
    expect(truncations("en")).toEqual(["en"]);
    expect(truncations("de-DE-x-foo")).toEqual(["de-DE-x-foo", "de-DE", "de"]);
  });

  it("finds the first requested tag, exact then truncated", () => {
    const available = new Set(["en", "fr", "pt-BR"]);
    expect(lookupLocale(["pt-BR"], available)).toBe("pt-BR");
    expect(lookupLocale(["fr-CA", "en"], available)).toBe("fr");
    expect(lookupLocale(["pt"], available)).toBeUndefined();
    expect(lookupLocale(["de", "en-US"], available)).toBe("en");
    expect(lookupLocale([], available)).toBeUndefined();
  });

  it("chains a locale, its truncations, then the fallback's, each once", () => {
    expect(localeChain("pt-BR", "en")).toEqual(["pt-BR", "pt", "en"]);
    expect(localeChain("en-GB", "en")).toEqual(["en-GB", "en"]);
    expect(localeChain("fr", "fr")).toEqual(["fr"]);
  });
});

describe("localeDirection", () => {
  it("reads right-to-left languages and their pseudo-locale", () => {
    for (const tag of ["ar", "ar-EG", "he", "fa", "ur", "ar-XB"]) {
      expect(localeDirection(tag), tag).toBe("rtl");
    }
    for (const tag of ["en", "fr", "ja", "en-XA", "zh-Hant"]) {
      expect(localeDirection(tag), tag).toBe("ltr");
    }
    expect(localeDirection("not a tag")).toBe("ltr");
  });
});

describe("localeDirection without the engine's text info", () => {
  it("falls back to the list of right-to-left languages", () => {
    const proto = Intl.Locale.prototype as unknown as Record<string, unknown>;
    const saved = Object.getOwnPropertyDescriptors(proto);
    const removed: string[] = [];
    for (const name of ["getTextInfo", "textInfo"]) {
      if (name in proto) {
        Object.defineProperty(proto, name, {
          value: undefined,
          configurable: true,
        });
        removed.push(name);
      }
    }
    try {
      expect(localeDirection("ar")).toBe("rtl");
      expect(localeDirection("ckb")).toBe("rtl");
      expect(localeDirection("en")).toBe("ltr");
    } finally {
      for (const name of removed)
        Object.defineProperty(proto, name, saved[name]!);
    }
    // Restored: the engine's answer again.
    expect(localeDirection("ar")).toBe("rtl");
  });
});
