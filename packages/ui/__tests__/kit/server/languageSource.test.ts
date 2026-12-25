/**
 * A served page's messages from more than its options' objects: an app's
 * `i18n` (its locales and fallback, what its sources load for the UI's
 * keys, its machine translations of the keys a locale lacks, the page made
 * again when they arrive), and `messages` given as JSON text or a source
 * function. Through `router.fetch()`, no socket.
 */
import type { TranslateRequest } from "@bunnery/i18n";
import { describe, expect, it, spyOn } from "bun:test";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { join } from "node:path";
import SECURITY_UI_ENGLISH from "../../../lib/security/english.gen.json" with { type: "json" };
import { fixtureSecurityUi } from "../../security/server/helpers";

const LOCALES_ENTRY = join(
  import.meta.dir,
  "fixtures",
  "locales-app",
  "entry.ts",
);

/**
 * The fixture page's catalogue: one message, and French and Brazilian
 * Portuguese built in (its `LOADERS`), so the server asks for what that page
 * shows rather than the whole security UI's English.
 */
const FIXTURE_CATALOGUE = {
  english: { "kit.locale.label": "Language" },
  builtIn: ["fr", "pt-BR"],
};

/** The security UI over the two-language fixture page, with that page's catalogue. */
function fixture(options: Parameters<typeof fixtureSecurityUi>[0] = {}) {
  return fixtureSecurityUi(options, {
    entry: LOCALES_ENTRY,
    catalogue: FIXTURE_CATALOGUE,
  });
}

/** The shell's config for `headers`. */
async function shell(
  ui: ReturnType<typeof fixture>,
  headers: Record<string, string> = {},
) {
  const response = await ui.router.fetch("/", { headers });
  const html = await response.text();
  const json =
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    )![1]!;
  return JSON.parse(json) as {
    i18n: {
      locale: string;
      locales: string[];
      fallbackLocale: string;
      messages: Record<string, Record<string, string>>;
    };
  };
}

const FRENCH = { "kit.locale.label": "Langue" };
const FR = { "accept-language": "fr" };
const DE = { "accept-language": "de" };

/** An app's own catalogue: its keys are not the UI's. */
const APP = defineMessages("app", { title: "Shop" });

/** Resolves after `ms`. */
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("a served UI with an app's i18n", () => {
  it("offers its locales and fallback, and shows its messages for the UI's keys", async () => {
    const i18n = createI18n({
      locales: ["en", "fr", "de"],
      fallbackLocale: "de",
      messages: { fr: FRENCH },
    });
    const ui = fixture({ i18n });
    expect(ui.config.i18n!.locales).toEqual(["en", "fr", "de"]);
    expect(ui.config.i18n!.fallbackLocale).toBe("de");
    const config = await shell(ui, FR);
    expect(config.i18n.locale).toBe("fr");
    expect(config.i18n.messages.fr).toEqual(FRENCH);
  });

  it("waits for a source's first load, and keeps the UI's keys though the app has catalogues", async () => {
    let calls = 0;
    const i18n = createI18n({
      catalogues: [APP],
      messages: {
        fr: async () => {
          calls += 1;
          await sleep(30);
          return JSON.stringify({ "app.title": "Boutique", ...FRENCH });
        },
      },
    });
    const ui = fixture({ i18n });
    const config = await shell(ui, FR);
    expect(config.i18n.messages.fr).toEqual(FRENCH);
    // Only the UI's keys reach the page.
    expect(JSON.stringify(config.i18n.messages)).not.toContain("Boutique");
    await shell(ui, FR);
    expect(calls).toBe(1);
  });

  it('with machineTranslation "ahead", machine-translates the UI\'s text a locale lacks, and serves it once it arrives', async () => {
    const requests: TranslateRequest[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const i18n = createI18n({
      locales: ["en", "fr", "de"],
      translate: fakeTranslator(async (request) => {
        requests.push(request);
        await gate;
        return `${request.lang}: ${request.enValue}`;
      }),
    });
    const ui = fixture({ i18n, machineTranslation: "ahead" });
    const before = await ui.router.fetch("/i18n/de.json");
    expect(await before.json()).toEqual({});
    const etag = before.headers.get("etag");
    for (let wait = 0; requests.length === 0 && wait < 100; wait++) {
      await sleep(10);
    }
    expect(requests.map((each) => [each.message, each.enValue])).toEqual([
      ["kit.locale.label", "Language"],
    ]);

    const arrived = new Promise<void>((resolve) => {
      const stop = i18n.subscribe(() => {
        stop();
        resolve();
      });
    });
    release();
    await arrived;
    const after = await ui.router.fetch("/i18n/de.json", {
      headers: { "if-none-match": etag! },
    });
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(etag);
    expect(await after.json()).toEqual({ "kit.locale.label": "de: Language" });
    // The page is made again with it.
    expect((await shell(ui, DE)).i18n.messages.de).toEqual({
      "kit.locale.label": "de: Language",
    });
  });

  it('with machineTranslation "ahead", asks nothing for a key the UI\'s own messages give, a language it has built in, or English', async () => {
    const requests: TranslateRequest[] = [];
    const i18n = createI18n({
      locales: ["en", "fr", "de"],
      translate: fakeTranslator((request) => {
        requests.push(request);
        return `${request.lang}: ${request.enValue}`;
      }),
    });
    const ui = fixture({
      i18n,
      machineTranslation: "ahead",
      messages: { de: { "kit.locale.label": "Sprache" } },
    });
    expect((await shell(ui, DE)).i18n.messages.de).toEqual({
      "kit.locale.label": "Sprache",
    });
    // French is built into the fixture page.
    await shell(ui, FR);
    await shell(ui, { "accept-language": "en" });
    await sleep(20);
    expect(requests).toEqual([]);
  });

  it('with machineTranslation "ahead" and the UI\'s own catalogue, asks for every English text its keys lack in a locale, once each, and serves them all', async () => {
    const requests: TranslateRequest[] = [];
    const i18n = createI18n({
      locales: ["en", "de"],
      translate: fakeTranslator((request) => {
        requests.push(request);
        return `${request.lang}: ${request.enValue}`;
      }),
    });
    const english = SECURITY_UI_ENGLISH as Record<string, string>;
    const lacking = Object.keys(english).filter(
      (key) => key !== "kit.locale.label",
    );
    // Keys with the same English share one request.
    const texts = new Set(lacking.map((key) => english[key]));
    const ui = fixtureSecurityUi(
      {
        i18n,
        machineTranslation: "ahead",
        messages: { de: { "kit.locale.label": "Sprache" } },
      },
      { entry: LOCALES_ENTRY },
    );
    await shell(ui, DE);
    let served: Record<string, string> = {};
    for (let wait = 0; wait < 300; wait++) {
      served = (await (
        await ui.router.fetch("/i18n/de.json")
      ).json()) as Record<string, string>;
      if (Object.keys(served).length > lacking.length) break;
      await sleep(10);
    }
    await shell(ui, DE);
    await sleep(20);
    const asked = requests.map((each) => each.enValue);
    expect(new Set(asked).size).toBe(asked.length);
    expect(new Set(asked)).toEqual(texts);
    expect(served["kit.locale.label"]).toBe("Sprache");
    for (const key of lacking) {
      expect(served[key], key).toBe(`de: ${english[key]}`);
    }
  }, 20_000);

  it("puts the UI's own messages over the app's", async () => {
    const i18n = createI18n({
      locales: ["en", "fr"],
      messages: { fr: { "kit.locale.label": "Langue (app)" } },
    });
    const ui = fixture({ i18n, messages: { fr: FRENCH } });
    expect((await shell(ui, FR)).i18n.messages.fr).toEqual(FRENCH);
  });
});

describe("a served UI's messages as JSON text or a source function", () => {
  it("reads JSON text as its object", async () => {
    const ui = fixture({ messages: { fr: JSON.stringify(FRENCH) } });
    expect(ui.config.i18n!.locales).toContain("fr");
    expect((await shell(ui, FR)).i18n.messages.fr).toEqual(FRENCH);
  });

  it("calls a source function once, before the first page in its locale", async () => {
    let calls = 0;
    const ui = fixture({
      messages: {
        fr: async () => {
          calls += 1;
          await sleep(20);
          return FRENCH;
        },
      },
    });
    expect(ui.config.i18n!.locales).toContain("fr");
    expect(calls).toBe(0);
    expect((await shell(ui, FR)).i18n.messages.fr).toEqual(FRENCH);
    const file = await ui.router.fetch("/i18n/fr.json");
    expect(await file.json()).toEqual(FRENCH);
    expect(calls).toBe(1);
  });

  it("leaves out what a source function loads with an argument the English lacks (warned), or under a key the UI does not have", async () => {
    const seen: string[] = [];
    const warn = spyOn(console, "warn").mockImplementation(
      (message: unknown) => {
        seen.push(String(message));
      },
    );
    try {
      const ui = fixture({
        messages: {
          fr: async () =>
            JSON.stringify({
              "kit.locale.label": "Langue {extra}",
              "kit.nothing": "Rien",
            }),
        },
      });
      expect((await shell(ui, FR)).i18n.messages.fr).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
    expect(seen.some((each) => each.includes("kit.locale.label"))).toBe(true);
  });
});

describe("the options refused", () => {
  const i18n = createI18n({ locales: ["en", "fr"] });
  it.each([
    [{ i18n: {} }, "i18n must be an instance createI18n() made"],
    [
      { i18n, locales: ["en"] },
      "locales comes from i18n: give it to createI18n(), not beside i18n",
    ],
    [
      { i18n, fallbackLocale: "fr" },
      "fallbackLocale comes from i18n: give it to createI18n(), not beside i18n",
    ],
    [
      { i18n, messages: { fr: async () => FRENCH } },
      'messages["fr"] is a function: with i18n, give source functions to createI18n()',
    ],
    [{ messages: { fr: "{ not json" } }, 'messages["fr"] is not JSON: '],
    [
      { messages: { fr: JSON.stringify({ "kit.nothing": "Rien" }) } },
      'messages["fr"]["kit.nothing"]: there is no message with this key',
    ],
  ])("%p", (options, message) => {
    expect(() => fixture(options as never)).toThrow(message);
  });
});
