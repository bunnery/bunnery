/**
 * What @bunnery/ui reads of an app's instance: the internals on the
 * instance itself (so a prebuilt mount's own copy of the package finds
 * them), `adopt` (a UI's keys made known, so what a source loads for them
 * is kept, checked and offered to `english()`), and `ask` (a machine
 * translation of one key the locale lacks).
 */
import type { EnglishEntry } from "../../lib/index";
import { describe, expect, it } from "bun:test";
import { createI18n } from "../../lib/index";
import { internalsOf } from "../../lib/internals";
import { fakeTranslator } from "../../lib/testing/index";
import { nextChange, recorder, SHOP, sleep, warnings } from "../n2/helpers";

const UI_ENGLISH = new Map([
  ["ui.title", "Title"],
  ["ui.count", "{count, plural, one {# job} other {# jobs}}"],
]);

/** A French source that also translates two of a UI's keys. */
const FRENCH = async () => ({
  "shop.hello": "Bonjour",
  "ui.title": "Titre",
  "ui.count": "{count, plural, one {# tâche} other {# tâches}}",
});

describe("the internals", () => {
  it("live on the instance, under a registered symbol, and nothing enumerates them", () => {
    const i18n = createI18n();
    const internals = internalsOf(i18n);
    expect(internals).toBeDefined();
    const key = Symbol.for("@bunnery/i18n.internals.v1");
    // What another copy of the package reads.
    expect((i18n as unknown as Record<symbol, unknown>)[key]).toBe(internals);
    // A spread copies enumerable symbols: none.
    expect(Object.getOwnPropertySymbols({ ...i18n })).toEqual([]);
  });

  it("are undefined for anything createI18n() did not make", () => {
    expect(internalsOf({})).toBeUndefined();
    expect(internalsOf(null)).toBeUndefined();
    expect(internalsOf("i18n")).toBeUndefined();
    expect(
      internalsOf({ [Symbol.for("@bunnery/i18n.internals.v1")]: 1 }),
    ).toBeUndefined();
  });
});

describe("adopt", () => {
  it("takes in what a source loaded for a UI's keys before they were known", async () => {
    const i18n = createI18n({ catalogues: [SHOP], messages: { fr: FRENCH } });
    const internals = internalsOf(i18n)!;
    const { seen } = await warnings(async () => {
      i18n.forLocale("fr");
      await internals.loaded("fr");
    });
    // The negative control: unknown keys are left out, with a warning.
    expect(internals.messagesOf("fr")["ui.title"]).toBeUndefined();
    expect(seen.some((each) => each.includes("ui.title"))).toBe(true);

    const changed = nextChange(i18n);
    internals.adopt({ english: UI_ENGLISH });
    expect(await changed).toBe("fr");
    expect(internals.messagesOf("fr")).toMatchObject({
      "shop.hello": "Bonjour",
      "ui.title": "Titre",
      "ui.count": "{count, plural, one {# tâche} other {# tâches}}",
    });
  });

  it("keeps a UI's keys a source loads after, with no warning", async () => {
    const i18n = createI18n({ catalogues: [SHOP], messages: { fr: FRENCH } });
    const internals = internalsOf(i18n)!;
    internals.adopt({ english: UI_ENGLISH });
    const { seen } = await warnings(async () => {
      i18n.forLocale("fr");
      await internals.loaded("fr");
    });
    expect(seen).toEqual([]);
    expect(internals.messagesOf("fr")["ui.title"]).toBe("Titre");
  });

  it("checks a UI's key against its English, or its table without one", async () => {
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        // JSON text, as a fetch answers: typed by the app's keys, an
        // object literal of a UI's keys alone would not compile.
        fr: async () =>
          JSON.stringify({
            "ui.title": "Titre {extra}",
            "ui.table": "Tableau {name}",
            "ui.wrong": "Faux {other}",
          }),
      },
    });
    const internals = internalsOf(i18n)!;
    internals.adopt({
      english: new Map([["ui.title", "Title"]]),
      table: {
        "ui.table": { args: ["name"], tags: [] },
        "ui.wrong": { args: ["name"], tags: [] },
      },
    });
    const { seen } = await warnings(async () => {
      i18n.forLocale("fr");
      await internals.loaded("fr");
    });
    const fr = internals.messagesOf("fr");
    expect(fr["ui.table"]).toBe("Tableau {name}");
    expect(fr["ui.title"]).toBeUndefined();
    expect(fr["ui.wrong"]).toBeUndefined();
    expect(seen.find((each) => each.includes("ui.wrong"))).toContain(
      "the loaded fr message ui.wrong is not used:",
    );
    // The place is said once, not twice.
    expect(seen.find((each) => each.includes("ui.wrong"))).not.toContain(
      "messages[",
    );
  });

  it("leaves a key the instance knows with its own English", () => {
    const i18n = createI18n({ catalogues: [SHOP] });
    const internals = internalsOf(i18n)!;
    internals.adopt({ english: new Map([["shop.hello", "Hi there"]]) });
    expect(internals.english.get("shop.hello")).toBe("Hello");
  });

  it("offers a UI's English to a source's english() and translate()", async () => {
    const seenKeys: string[] = [];
    const i18n = createI18n({
      catalogues: [SHOP],
      translate: fakeTranslator(),
      messages: {
        fr: async (lang, helpers) => {
          for await (const entry of helpers.english()) {
            seenKeys.push((entry as EnglishEntry).key);
          }
          return helpers.translate(helpers.english(), lang);
        },
      },
    });
    const internals = internalsOf(i18n)!;
    internals.adopt({ english: UI_ENGLISH });
    i18n.forLocale("fr");
    await internals.loaded("fr");
    expect(seenKeys).toContain("ui.title");
    expect(internals.messagesOf("fr")["ui.title"]).toBe("fr: Title");
  });
});

describe("ask", () => {
  it("machine-translates a key the locale lacks, once", async () => {
    const translator = recorder();
    const i18n = createI18n({ translate: translator.single, locales: ["fr"] });
    const internals = internalsOf(i18n)!;
    i18n.forLocale("fr");
    const changed = nextChange(i18n);
    void internals.ask("fr", "ui.title", "Title");
    void internals.ask("fr", "ui.title", "Title");
    expect(await changed).toBe("fr");
    expect(internals.messagesOf("fr")["ui.title"]).toBe("fr: Title");
    expect(translator.calls).toHaveLength(1);
    expect(translator.calls[0]).toMatchObject({
      lang: "fr",
      message: "ui.title",
      enValue: "Title",
    });
  });

  it("asks nothing for a key a source has, for English, or without a translator", async () => {
    const translator = recorder();
    const i18n = createI18n({
      translate: translator.single,
      locales: ["fr"],
      messages: { fr: { "ui.title": "Titre" } },
    });
    const internals = internalsOf(i18n)!;
    i18n.forLocale("fr");
    void internals.ask("fr", "ui.title", "Title");
    void internals.ask("en", "ui.other", "Other");
    const without = createI18n({ locales: ["fr"] });
    void internalsOf(without)!.ask("fr", "ui.title", "Title");
    await sleep(20);
    expect(translator.calls).toEqual([]);
    expect(internalsOf(without)!.messagesOf("fr")).toEqual({});
  });

  it("returns one promise to every caller while a key is on its way, settled once it arrived", async () => {
    const translator = recorder();
    const i18n = createI18n({ translate: translator.single, locales: ["fr"] });
    const internals = internalsOf(i18n)!;
    i18n.forLocale("fr");
    const first = internals.ask("fr", "ui.title", "Title");
    const second = internals.ask("fr", "ui.title", "Title");
    expect(first).toBeInstanceOf(Promise);
    expect(second).toBe(first);
    await first;
    expect(internals.messagesOf("fr")["ui.title"]).toBe("fr: Title");
    expect(translator.calls).toHaveLength(1);
  });

  it("returns undefined when it asks nothing", () => {
    const translator = recorder();
    const i18n = createI18n({
      translate: translator.single,
      locales: ["fr"],
      messages: { fr: { "ui.title": "Titre" } },
    });
    const internals = internalsOf(i18n)!;
    i18n.forLocale("fr");
    expect(internals.ask("fr", "ui.title", "Title")).toBeUndefined();
    expect(internals.ask("en", "ui.other", "Other")).toBeUndefined();
    const without = createI18n({ locales: ["fr"] });
    expect(
      internalsOf(without)!.ask("fr", "ui.title", "Title"),
    ).toBeUndefined();
  });

  it("tell whether the instance translates, and how long one call may take", () => {
    const translator = recorder();
    expect(internalsOf(createI18n())!.translates).toBe(false);
    const given = internalsOf(
      createI18n({ translate: translator.single, limits: { timeoutMs: 1234 } }),
    )!;
    expect(given.translates).toBe(true);
    expect(given.translateTimeoutMs).toBe(1234);
    expect(internalsOf(createI18n())!.translateTimeoutMs).toBe(10_000);
  });
});
