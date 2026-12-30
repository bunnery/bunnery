/**
 * A mount's shape check of the language options, the default offered
 * locales, and the server functions' `resolveI18n` (the check of a host's
 * messages is @bunnery/i18n's, tested there).
 */
import { describe, expect, it } from "bun:test";
import type { MessageTable } from "../../../lib/kit/browser/i18n/check";
import {
  offeredLocales,
  resolveMountLocale,
} from "../../../lib/kit/browser/i18n/check";
import { resolveI18n } from "../../../lib/kit/options";

const TABLE: MessageTable = {
  "kit.locale.label": { args: [], tags: [] },
  "jobs.runners.killed": { args: ["count", "runner"], tags: [] },
  "jobs.runners.help": { args: [], tags: ["link"] },
};

describe("resolveMountLocale", () => {
  it("canonicalises and defaults", () => {
    expect(resolveMountLocale({}, "mountJobsUi")).toEqual({
      locale: "auto",
      fallbackLocale: "en",
      locales: undefined,
      messages: {},
      sources: {},
      i18n: undefined,
      machineTranslation: "on-demand",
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
      sources: {},
      i18n: undefined,
      machineTranslation: "on-demand",
    });
  });

  it("ignores a served page's own i18n, as `{ ...ui.config }` passes it", () => {
    const page = {
      option: "auto",
      locale: "fr",
      fallbackLocale: "en",
      locales: ["en", "fr"],
      messages: {},
      messagesPath: "/admin/jobs/i18n",
    };
    expect(
      resolveMountLocale({ i18n: page } as never, "mountJobsUi").i18n,
    ).toBeUndefined();
    // Negative control: anything else that is not an instance is refused.
    expect(() =>
      resolveMountLocale(
        { i18n: { ...page, messagesPath: undefined, option: 1 } } as never,
        "mountJobsUi",
      ),
    ).toThrow(
      new TypeError("mountJobsUi: i18n must be an instance createI18n() made"),
    );
  });

  it.each([
    [
      { locale: "not a tag" },
      'mountJobsUi: locale must be "auto" or a BCP 47 language tag, not "not a tag"',
    ],
    [
      { fallbackLocale: 3 },
      "mountJobsUi: fallbackLocale must be a BCP 47 language tag, not 3",
    ],
    [
      { locales: [] },
      "mountJobsUi: locales must be a non-empty array of language tags",
    ],
    [
      { locales: ["fr", "??"] },
      'mountJobsUi: each of locales must be a BCP 47 language tag, not "??"',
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
      onDemand: null,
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
      'locale must be "auto" or a BCP 47 language tag ("fr", "pt-BR"), not "??"',
    ],
    [
      { fallbackLocale: "" },
      'fallbackLocale must be a BCP 47 language tag ("en"), not ""',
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
    expect(() => resolveI18n(options as never, fail, { table: TABLE })).toThrow(
      message,
    );
  });
});
