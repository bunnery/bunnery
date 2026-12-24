/**
 * The checks of a host's messages: their shape, ICU, keys, arguments and
 * tags against a UI's table; a mount's shape check; the default offered
 * locales; and the server functions' `resolveI18n`.
 */
import { describe, expect, it } from "bun:test";
import type { MessageTable } from "../../../lib/kit/browser/i18n/check";
import {
  messagesProblems,
  offeredLocales,
  resolveMountLocale,
} from "../../../lib/kit/browser/i18n/check";
import { resolveI18n } from "../../../lib/kit/options";

const TABLE: MessageTable = {
  "kit.locale.label": { args: [], tags: [] },
  "jobs.runners.killed": { args: ["count", "runner"], tags: [] },
  "jobs.runners.help": { args: [], tags: ["link"] },
};

describe("messagesProblems", () => {
  it("passes good messages, partial ones included", () => {
    expect(
      messagesProblems(
        {
          fr: {
            "kit.locale.label": "Langue",
            "jobs.runners.killed":
              "{count, plural, one {# exécution arrêtée} other {# exécutions arrêtées}} sur {runner}",
          },
          "pt-br": { "jobs.runners.help": "Leia <link>como</link>." },
        },
        TABLE,
      ),
    ).toEqual([]);
    expect(messagesProblems(undefined, TABLE)).toEqual([]);
  });

  it("names each problem with its locale and key", () => {
    expect(
      messagesProblems(
        {
          fr: {
            "kit.locale.lable": "Langue",
            "kit.locale.label": "  ",
            "jobs.runners.killed": "{count} sur {machine}",
            "jobs.runners.help": "Lire <a>ceci</a>",
          },
          "not a tag": {},
          de: "Sprache",
          es: { "kit.locale.label": "{oops" },
        },
        TABLE,
      ),
    ).toEqual([
      'messages["fr"]["kit.locale.lable"]: there is no message with this key',
      'messages["fr"]["kit.locale.label"] must be a non-empty string',
      'messages["fr"]["jobs.runners.killed"]: {machine} is not an argument of this message (it takes {count}, {runner})',
      'messages["fr"]["jobs.runners.help"]: <a> is not a tag of this message',
      'messages["not a tag"]: "not a tag" is not a BCP 47 language tag',
      'messages["de"] must be an object of keys and messages',
      'messages["es"]["kit.locale.label"]: Expected , or } after {oops at 5 in "{oops"',
    ]);
    expect(messagesProblems([], TABLE)).toEqual([
      "messages must be an object of locales, each an object of keys",
    ]);
  });

  it("without a table, checks the shape and ICU only", () => {
    expect(messagesProblems({ fr: { anything: "Bonjour {x}" } })).toEqual([]);
    expect(messagesProblems({ fr: { anything: "{x" } })).toHaveLength(1);
  });
});

describe("resolveMountLocale", () => {
  it("canonicalises and defaults", () => {
    expect(resolveMountLocale({}, "mountJobsUi")).toEqual({
      locale: "auto",
      fallbackLocale: "en",
      locales: undefined,
      messages: {},
    });
    expect(
      resolveMountLocale(
        {
          locale: "pt-br",
          fallbackLocale: "EN",
          locales: ["fr", "FR", "de"],
          messages: { "pt-br": { a: "b" } },
        },
        "mountJobsUi",
      ),
    ).toEqual({
      locale: "pt-BR",
      fallbackLocale: "en",
      locales: ["fr", "de"],
      messages: { "pt-BR": { a: "b" } },
    });
  });

  it.each([
    [
      { locale: "not a tag" },
      'mountJobsUi: locale must be "auto" or a BCP 47 language tag',
    ],
    [
      { fallbackLocale: 3 },
      "mountJobsUi: fallbackLocale must be a BCP 47 language tag",
    ],
    [
      { locales: [] },
      "mountJobsUi: locales must be a non-empty array of language tags",
    ],
    [
      { locales: ["fr", "??"] },
      "mountJobsUi: each of locales must be a BCP 47 language tag",
    ],
    [
      { messages: [] },
      "mountJobsUi: messages must be an object of locales, each an object of keys",
    ],
    [
      { messages: { fr: { a: 1 } } },
      'mountJobsUi: messages["fr"] must be an object of strings',
    ],
  ])("refuses %p with a TypeError", (options, message) => {
    expect(() => resolveMountLocale(options as never, "mountJobsUi")).toThrow(
      new TypeError(message),
    );
  });
});

describe("offeredLocales", () => {
  it("is locales when given, else the built-in ones, the messages' and a fixed locale", () => {
    expect(offeredLocales(["de"], ["en"], { fr: {} }, "es")).toEqual(["de"]);
    expect(offeredLocales(undefined, ["en"], { fr: {}, en: {} }, "es")).toEqual(
      ["en", "fr", "es"],
    );
    expect(offeredLocales(undefined, ["en", "en-XA"], {}, "auto")).toEqual([
      "en",
      "en-XA",
    ]);
  });
});

describe("resolveI18n", () => {
  const fail = (message: string, context: Record<string, unknown>) =>
    Object.assign(new Error(message), { context });

  it("defaults to auto, English and no messages", () => {
    expect(resolveI18n({}, fail)).toEqual({
      option: "auto",
      locale: "en",
      dir: "ltr",
      fallbackLocale: "en",
      locales: ["en"],
      messages: {},
      messagesPath: null,
    });
  });

  it("starts in a fixed locale, with its direction, and offers it", () => {
    const config = resolveI18n(
      { locale: "ar", messages: { fr: { "kit.locale.label": "Langue" } } },
      fail,
      { table: TABLE },
    );
    expect(config).toMatchObject({
      option: "ar",
      locale: "ar",
      dir: "rtl",
      locales: ["en", "fr", "ar"],
    });
  });

  it.each([
    [
      { locale: "??" },
      'locale must be "auto" or a BCP 47 language tag ("fr", "pt-BR")',
    ],
    [
      { fallbackLocale: "" },
      'fallbackLocale must be a BCP 47 language tag ("en")',
    ],
    [
      { locales: "fr" },
      "locales must be a non-empty array of BCP 47 language tags",
    ],
    [{ locales: ["fr", 1] }, "locales: 1 is not a BCP 47 language tag"],
    [
      { locale: "de", locales: ["fr", "en"] },
      "locale de is not one of locales (fr, en)",
    ],
    [
      { messages: { fr: { nope: "x" } } },
      'messages["fr"]["nope"]: there is no message with this key',
    ],
    [
      { messages: { fr: { nope: "x", "kit.locale.label": "" } } },
      'messages["fr"]["nope"]: there is no message with this key (and 1 more problem)',
    ],
  ])("refuses %p with the UI's error", (options, message) => {
    expect(() => resolveI18n(options, fail, { table: TABLE })).toThrow(message);
  });
});
