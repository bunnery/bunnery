/**
 * Machine translation: on demand at render (the fallback at once, the
 * translation swapped in), deduplication, batching by count and
 * characters, the limits (concurrency, a minute's quota, a day's
 * characters, retries honouring `retryAfterMs`, the timeout, the circuit),
 * the checks on what arrives, the cache keyed by the English's hash,
 * provenance, `ready()` and the bulk helper.
 */
import { describe, expect, it } from "bun:test";
import { createI18n, defineMessages } from "../../lib/index";
import { memoryStore } from "../../lib/testing/index";
import { SHOP, nextChange, recorder, sleep, warnings } from "./helpers";

/** The store key of `english` in `locale`: the first 16 hex digits of its SHA-256. */
async function storeKey(locale: string, english: string): Promise<string> {
  const hex = new Bun.CryptoHasher("sha256").update(english).digest("hex");
  return `i18n:mt:${locale}:${hex.slice(0, 16)}`;
}

describe("on demand", () => {
  it("shows the fallback at once, then the translation, and tells subscribers", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: r.many,
    });
    const fr = i18n.forLocale("fr");
    const changed = nextChange(i18n);
    expect(fr.t(SHOP.items, { count: 2 })).toBe("2 items");
    expect(await changed).toBe("fr");
    expect(fr.t(SHOP.items, { count: 2 })).toBe("fr: 2 items");
    expect(r.calls).toHaveLength(1);
    const [call] = r.calls;
    expect({ ...call, signal: call!.signal instanceof AbortSignal }).toEqual({
      lang: "fr",
      message: "shop.items",
      enValue: "{count, plural, one {# item} other {# items}}",
      signal: true,
    });
    i18n.close();
  });

  it("collects the keys a page meets into one batch, one request per English", async () => {
    const TWINS = defineMessages("twins", { a: "Same", b: "Same", c: "Other" });
    const r = recorder();
    const i18n = createI18n({
      catalogues: [TWINS],
      locales: ["de"],
      translate: r.many,
    });
    const de = i18n.forLocale("de");
    de.t(TWINS.a);
    de.t(TWINS.b);
    de.t(TWINS.c);
    de.t(TWINS.a);
    await nextChange(i18n);
    expect(r.batches).toEqual([2]);
    expect(r.calls.map((c) => c.enValue).sort()).toEqual(["Other", "Same"]);
    expect([de.t(TWINS.a), de.t(TWINS.b), de.t(TWINS.c)]).toEqual([
      "de: Same",
      "de: Same",
      "de: Other",
    ]);
    i18n.close();
  });

  it("is never asked for English, nor for a key the locale has", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["en-GB", "fr-CA"],
      messages: { fr: { "shop.hello": "Bonjour" } },
      translate: r.single,
    });
    i18n.forLocale("en-GB").t(SHOP.bye);
    i18n.forLocale("fr-CA").t(SHOP.hello);
    await sleep(80);
    expect(r.calls).toEqual([]);
    i18n.close();
  });

  it("negative control: a key the locale lacks is asked for", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr-CA"],
      messages: { fr: { "shop.hello": "Bonjour" } },
      translate: r.single,
    });
    i18n.forLocale("fr-CA").t(SHOP.bye);
    await nextChange(i18n);
    expect(r.calls.map((c) => [c.lang, c.message])).toEqual([
      ["fr-CA", "shop.bye"],
    ]);
    i18n.close();
  });
});

describe("batches", () => {
  it("are cut by count and by characters, whichever comes first", async () => {
    const many = defineMessages(
      "many",
      Object.fromEntries(
        Array.from({ length: 7 }, (_, i) => [`k${i}`, `Message number ${i}`]),
      ),
    );
    const r = recorder();
    const i18n = createI18n({
      catalogues: [many],
      locales: ["fr"],
      translate: r.many,
      limits: { batchSize: 3, batchCharacters: 40 },
    });
    await i18n.ready("fr");
    // 16 characters each: two fit under 40, so characters cut before count.
    expect(r.batches).toEqual([2, 2, 2, 1]);
    const by3 = recorder();
    const second = createI18n({
      catalogues: [many],
      locales: ["fr"],
      translate: by3.many,
      limits: { batchSize: 3 },
    });
    await second.ready("fr");
    expect(by3.batches).toEqual([3, 3, 1]);
  });
});

describe("limits", () => {
  it("never has more than concurrency requests in flight", async () => {
    const keys = defineMessages(
      "c",
      Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [`k${i}`, `Text ${i}`]),
      ),
    );
    const r = recorder(async (request) => {
      await sleep(10);
      return `fr: ${request.enValue}`;
    });
    const i18n = createI18n({
      catalogues: [keys],
      locales: ["fr"],
      translate: r.single,
      limits: { concurrency: 3 },
    });
    await i18n.ready("fr");
    expect(r.calls).toHaveLength(12);
    expect(r.peak).toBe(3);
  });

  it("negative control: with a higher concurrency the peak is higher", async () => {
    const keys = defineMessages(
      "c",
      Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [`k${i}`, `Text ${i}`]),
      ),
    );
    const r = recorder(async (request) => {
      await sleep(10);
      return `fr: ${request.enValue}`;
    });
    const i18n = createI18n({
      catalogues: [keys],
      locales: ["fr"],
      translate: r.single,
      limits: { concurrency: 8 },
    });
    await i18n.ready("fr");
    expect(r.peak).toBe(8);
  });

  it("holds a request past the minute's quota", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: r.single,
      limits: { perMinute: 2 },
    });
    const fr = i18n.forLocale("fr");
    fr.t(SHOP.hello);
    fr.t(SHOP.bye);
    fr.t(SHOP.greet, { name: "Ada" });
    await sleep(100);
    expect(r.calls).toHaveLength(2);
    i18n.close();
  });

  it("stops at the day's characters, telling it once, and the text falls back", async () => {
    const r = recorder();
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: r.single,
        // "Hello" (5) fits; "Goodbye" (7) would pass 10.
        limits: { charactersPerDay: 10 },
      });
      await i18n.ready("fr", {
        catalogues: [defineMessages("shop", { hello: "Hello" })],
      });
      await i18n.ready("fr", {
        catalogues: [defineMessages("shop", { bye: "Goodbye" })],
      });
      await i18n.ready("fr", {
        catalogues: [defineMessages("shop", { greet: "Hello, {name}" })],
      });
      const fr = i18n.forLocale("fr");
      expect([fr.t(SHOP.hello), fr.t(SHOP.bye)]).toEqual([
        "fr: Hello",
        "Goodbye",
      ]);
    });
    expect(r.calls.map((c) => c.enValue)).toEqual(["Hello"]);
    expect(seen).toEqual([
      "createI18n: today's 10 characters for the translator are spent; nothing more is sent until tomorrow (UTC), and the text falls back meanwhile",
    ]);
  });

  it("retries a failure after the retryAfterMs it carries", async () => {
    let tries = 0;
    const times: number[] = [];
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: async (request) => {
        times.push(Date.now());
        if (++tries === 1) {
          throw Object.assign(new Error("429 Too Many Requests"), {
            retryAfterMs: 120,
          });
        }
        return `fr: ${request.enValue}`;
      },
    });
    await i18n.ready("fr", {
      catalogues: [defineMessages("shop", { hello: "Hello" })],
    });
    expect(tries).toBe(2);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(110);
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("fr: Hello");
  });

  it("aborts a request at timeoutMs and counts it as a failure", async () => {
    const signals: AbortSignal[] = [];
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: (request) => {
          signals.push(request.signal);
          return new Promise(() => {});
        },
        limits: { timeoutMs: 30, retries: 0 },
      });
      await i18n.ready("fr", {
        catalogues: [defineMessages("shop", { hello: "Hello" })],
      });
      expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Hello");
    });
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(seen).toEqual([
      "createI18n: the translator failed 1 times in a row; no call for 60000 ms, and the text falls back meanwhile",
    ]);
  });

  it("does not retry an error carrying retryable: false, and opens the circuit at once", async () => {
    let tries = 0;
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: async () => {
          tries++;
          throw Object.assign(new Error("wrong key"), { retryable: false });
        },
        limits: { retries: 2, cooldownMs: 150 },
      });
      const one = (key: "hello" | "bye") =>
        i18n.ready("fr", {
          catalogues: [defineMessages("shop", { [key]: SHOP[key].message })],
        });
      await one("hello");
      expect(tries).toBe(1);
      await one("bye");
      expect(tries).toBe(1);
      await sleep(170);
      await one("bye");
      expect(tries).toBe(2);
    });
    expect(seen).toEqual([
      "createI18n: the translator failed 1 times in a row; no call for 150 ms, and the text falls back meanwhile",
      "createI18n: the translator failed 2 times in a row; no call for 150 ms, and the text falls back meanwhile",
    ]);
  });

  it("negative control: retryable true, a string or no mark is retried", async () => {
    for (const mark of [{ retryable: true }, { retryable: "false" }, {}]) {
      let tries = 0;
      await warnings(async () => {
        const i18n = createI18n({
          catalogues: [SHOP],
          locales: ["fr"],
          translate: async () => {
            tries++;
            throw Object.assign(new Error("down"), mark, { retryAfterMs: 1 });
          },
          limits: { retries: 2 },
        });
        await i18n.ready("fr", {
          catalogues: [defineMessages("shop", { hello: "Hello" })],
        });
      });
      expect(tries, JSON.stringify(mark)).toBe(3);
    }
  });

  it("opens the circuit once a request has spent its retries, and calls nothing for cooldownMs", async () => {
    let tries = 0;
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: async () => {
          tries++;
          throw Object.assign(new Error("down"), { retryAfterMs: 1 });
        },
        limits: { retries: 2, cooldownMs: 150 },
      });
      const one = (key: "hello" | "bye") =>
        i18n.ready("fr", {
          catalogues: [defineMessages("shop", { [key]: SHOP[key].message })],
        });
      await one("hello");
      expect(tries).toBe(3);
      await one("bye");
      expect(tries).toBe(3);
      await sleep(170);
      await one("bye");
      expect(tries).toBe(6);
    });
    expect(seen).toEqual([
      "createI18n: the translator failed 3 times in a row; no call for 150 ms, and the text falls back meanwhile",
      "createI18n: the translator failed 6 times in a row; no call for 150 ms, and the text falls back meanwhile",
    ]);
  });
});

describe("what arrives", () => {
  it("is refused when it names a foreign argument, told once and not cached", async () => {
    const store = memoryStore();
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: async () => "Bonjour, {nom}",
        cache: { store },
        limits: { cooldownMs: 30 },
      });
      const only = [defineMessages("shop", { greet: "Hello, {name}" })];
      await i18n.ready("fr", { catalogues: only });
      expect(i18n.forLocale("fr").t(SHOP.greet, { name: "Ada" })).toBe(
        "Hello, Ada",
      );
      expect(await store.get(await storeKey("fr", "Hello, {name}"))).toBe(
        undefined,
      );
      await sleep(40);
      await i18n.ready("fr", { catalogues: only });
    });
    expect(seen).toEqual([
      "createI18n: the machine translation of shop.greet into fr is not used: it names {nom}, which the English message does not have",
    ]);
  });

  it("is refused when a plural lacks a category its locale uses", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        locales: ["pl"],
        translate: async () =>
          "{count, plural, one {# rzecz} other {# rzeczy}}",
      });
      await i18n.ready("pl", {
        catalogues: [defineMessages("shop", { items: SHOP.items.message })],
      });
      expect(i18n.forLocale("pl").t(SHOP.items, { count: 3 })).toBe("3 items");
    });
    expect(seen).toEqual([
      'createI18n: the machine translation of shop.items into pl is not used: {count, plural} has no "few", "many" branch, which pl uses',
    ]);
  });

  it("negative control: a usable answer is kept", async () => {
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["pl"],
      translate: async () =>
        "{count, plural, one {# rzecz} few {# rzeczy} many {# rzeczy} other {# rzeczy}}",
    });
    await i18n.ready("pl");
    expect(i18n.forLocale("pl").t(SHOP.items, { count: 3 })).toBe("3 rzeczy");
  });
});

describe("the cache", () => {
  it("keys a translation by its locale and the hash of its English, for machineTtl", async () => {
    const store = memoryStore();
    const writes: [string, unknown, unknown][] = [];
    const watched = {
      get: store.get,
      set: (key: string, value: unknown, options?: { ttl?: number | null }) => {
        writes.push([key, value, options]);
        return store.set(key, value, options);
      },
    };
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: recorder().many,
      cache: { store: watched, machineTtl: 5_000 },
    });
    await i18n.ready("fr", {
      catalogues: [defineMessages("shop", { hello: "Hello" })],
    });
    expect(writes).toEqual([
      [
        await storeKey("fr", "Hello"),
        {
          value: "fr: Hello",
          source: "machine",
          translator: "recorder",
          at: expect.any(Number),
        },
        { ttl: 5_000 },
      ],
    ]);
  });

  it("is reused by another instance on the same English, and an edited English is translated again", async () => {
    const store = memoryStore();
    const first = recorder();
    await createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: first.many,
      cache: { store },
    }).ready("fr");
    expect(first.calls).toHaveLength(5);
    const second = recorder();
    const edited = defineMessages("shop", { ...SHOP.messages, bye: "Bye now" });
    const again = createI18n({
      catalogues: [edited],
      locales: ["fr"],
      translate: second.many,
      cache: { store },
    });
    await again.ready("fr");
    expect(second.calls.map((c) => c.enValue)).toEqual(["Bye now"]);
    expect(again.forLocale("fr").t(edited.hello)).toBe("fr: Hello");
  });

  it("keeps a human translation over a machine one", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: { fr: { "shop.hello": "Bonjour" } },
      translate: r.many,
    });
    await i18n.ready("fr");
    expect(r.calls.map((c) => c.message)).not.toContain("shop.hello");
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
    expect(i18n.provenance("fr", "shop.hello")).toBeUndefined();
    expect(i18n.provenance("fr", "shop.bye")).toEqual({
      value: "fr: Goodbye",
      source: "machine",
      translator: "recorder",
      at: expect.any(Number),
    });
  });
});

describe("ready()", () => {
  it("resolves once every key is translated, and when the translator fails", async () => {
    const ok = createI18n({
      catalogues: [SHOP],
      locales: ["fr"],
      translate: recorder().single,
    });
    await ok.ready("fr");
    expect(ok.forLocale("fr").t(SHOP.terms)).toBe("fr: Read the terms");
    const { seen } = await warnings(async () => {
      const failing = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: async () => {
          throw new Error("down");
        },
        limits: { retries: 0 },
      });
      await failing.ready("fr");
      expect(failing.forLocale("fr").t(SHOP.terms)).toBe("Read the terms");
    });
    expect(seen).toHaveLength(1);
  });
});

describe("the bulk helper", () => {
  const bulkCatalogue = defineMessages(
    "bulk",
    Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [`k${i}`, `Line ${i}`]),
    ),
  );

  it("translates the English stream in batches, skipping what the code gives", async () => {
    const r = recorder();
    const i18n = createI18n({
      catalogues: [bulkCatalogue],
      messages: {
        es: { "bulk.k0": "Línea 0" },
        // The function fills the rest of the language.
        "es-MX": async (lang, { english, translate }) =>
          translate(english(), lang),
      },
      translate: r.many,
      limits: { batchSize: 10 },
    });
    await i18n.ready("es-MX");
    expect(r.batches).toEqual([10, 10, 4]);
    const mx = i18n.forLocale("es-MX");
    expect(mx.t(bulkCatalogue.k0)).toBe("Línea 0");
    expect(mx.t(bulkCatalogue.k7)).toBe("es-MX: Line 7");
  });

  it("reads NDJSON bytes, and a second run asks only for what is missing", async () => {
    const lines = (count: number) =>
      new Blob([
        Array.from(
          { length: count },
          (_, i) =>
            `${JSON.stringify({ key: `bulk.k${i}`, message: `Line ${i}` })}\n`,
        ).join(""),
      ]).stream();
    const r = recorder();
    let size = 10;
    const i18n = createI18n({
      catalogues: [bulkCatalogue],
      messages: {
        fr: async (lang, { translate }) => translate(lines(size), lang),
      },
      translate: r.many,
    });
    // refresh() loads the source alone; ready() would also ask for the rest.
    await i18n.refresh("fr");
    expect(r.calls).toHaveLength(10);
    size = 25;
    await i18n.refresh("fr");
    expect(r.calls).toHaveLength(25);
    expect(i18n.forLocale("fr").t(bulkCatalogue.k24)).toBe("fr: Line 24");
  });

  it("refuses a line that is not an entry, naming it", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [bulkCatalogue],
        messages: {
          fr: async (lang, { translate }) =>
            translate(
              new Blob([
                '{"key":"bulk.k0","message":"Line 0"}\n{"key":1}\n',
              ]).stream(),
              lang,
            ),
        },
        translate: recorder().many,
      });
      await i18n.ready("fr");
    });
    expect(seen).toEqual([
      "createI18n: the messages of fr did not load; the text falls back",
    ]);
  });

  it("is refused without a translator", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [bulkCatalogue],
        messages: {
          fr: async (lang, { english, translate }) =>
            translate(english(), lang),
        },
      });
      await i18n.ready("fr");
    });
    expect(seen).toHaveLength(1);
  });
});
