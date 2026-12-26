/**
 * Source functions: called on first need, one load at a time per locale;
 * JSON, objects, a `Response` and `notModified`; a slow, failing or invalid
 * load keeps the last good copy; a stale copy is served while it reloads;
 * `refresh()`, `refreshInterval`, the store, `subscribe()`, `ready()` and
 * `close()`.
 */
import { describe, expect, it } from "bun:test";
import { createI18n } from "../../lib/index";
import { memoryStore } from "../../lib/testing/index";
import { SHOP, nextChange, sleep, warnings } from "./helpers";

const FR = {
  "shop.hello": "Bonjour",
  "shop.items": "{count, plural, one {# article} other {# articles}}",
};

describe("a source function", () => {
  it("is called on first need, shows the fallback meanwhile, then its text", async () => {
    const asked: string[] = [];
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async (lang) => {
          asked.push(lang);
          await sleep(5);
          return FR;
        },
      },
    });
    expect(asked).toEqual([]);
    const fr = i18n.forLocale("fr");
    expect(fr.t(SHOP.hello)).toBe("Hello");
    expect(await nextChange(i18n)).toBe("fr");
    expect(fr.t(SHOP.hello)).toBe("Bonjour");
    expect(fr.t(SHOP.items, { count: 2 })).toBe("2 articles");
    // One load, however many asked meanwhile.
    i18n.forLocale("fr");
    expect(asked).toEqual(["fr"]);
    i18n.close();
  });

  it("may answer directly, as a synchronous bun:sqlite query does: an object, JSON text or notModified", async () => {
    const { Database } = await import("bun:sqlite");
    const db = new Database(":memory:");
    db.run("CREATE TABLE messages (locale TEXT, key TEXT, text TEXT)");
    for (const [key, text] of Object.entries(FR)) {
      db.run("INSERT INTO messages VALUES ('fr', ?, ?)", [key, text]);
    }
    const query = db.query<{ key: string; text: string }, [string]>(
      "SELECT key, text FROM messages WHERE locale = ?",
    );
    let round = 0;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        // No `async`: the rows, read synchronously, are the answer.
        fr: (lang) => {
          round++;
          if (round === 2) return { notModified: true } as const;
          return Object.fromEntries(
            query.all(lang).map((row) => [row.key, row.text]),
          );
        },
        de: () => JSON.stringify({ "shop.hello": "Hallo" }),
      },
    });
    const { seen } = await warnings(async () => {
      await i18n.ready("fr");
      await i18n.ready("de");
      await i18n.refresh("fr");
    });
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
    expect(i18n.forLocale("fr").t(SHOP.items, { count: 2 })).toBe("2 articles");
    expect(i18n.forLocale("de").t(SHOP.hello)).toBe("Hallo");
    expect(round).toBe(2);
    expect(seen).toEqual([]);
    i18n.close();
    db.close();
  });

  it("a source that throws synchronously keeps the fallback and is logged, as a rejection is", async () => {
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: () => {
          throw new Error("the table is missing");
        },
      },
    });
    const { seen } = await warnings(() => i18n.ready("fr"));
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Hello");
    expect(seen.join("\n")).toContain("did not load");
    i18n.close();
  });

  it("offers its locale, and loads once however many ask at once", async () => {
    let calls = 0;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async () => {
          calls++;
          await sleep(10);
          return JSON.stringify(FR);
        },
      },
    });
    expect(i18n.negotiate("fr")).toBe("fr");
    await Promise.all([i18n.ready("fr"), i18n.ready("fr"), i18n.refresh("fr")]);
    expect(calls).toBe(1);
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
  });

  it("reads a Response: its JSON and ETag, and a 304 keeps the copy", async () => {
    const etags: (string | undefined)[] = [];
    let round = 0;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async (_lang, { etag }) => {
          etags.push(etag);
          round++;
          return round === 1
            ? new Response(JSON.stringify(FR), { headers: { etag: '"v1"' } })
            : new Response(null, { status: 304 });
        },
      },
    });
    await i18n.ready("fr");
    await i18n.refresh("fr");
    expect(etags).toEqual([undefined, '"v1"']);
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
  });

  it("keeps the copy on { notModified: true }", async () => {
    let round = 0;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async () => (++round === 1 ? FR : { notModified: true }),
      },
    });
    await i18n.ready("fr");
    await i18n.refresh();
    expect(round).toBe(2);
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
  });

  it("keeps the last good copy when a load fails, is invalid or answers an error", async () => {
    const answers: (() => Promise<unknown>)[] = [
      async () => FR,
      async () => {
        throw new Error("the service is down");
      },
      async () => ["not", "messages"],
      async () => new Response("nope", { status: 500 }),
      async () => "{not json",
    ];
    let round = 0;
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        messages: { fr: () => answers[round++]!() as Promise<never> },
      });
      await i18n.ready("fr");
      for (let i = 1; i < answers.length; i++) await i18n.refresh("fr");
      expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
    });
    expect(seen).toEqual([
      "createI18n: the messages of fr did not load; the last copy is kept",
      "createI18n: the messages of fr did not load; the last copy is kept",
      "createI18n: the messages of fr did not load; the last copy is kept",
      "createI18n: the messages of fr did not load; the last copy is kept",
    ]);
  });

  it("drops each message that fails its checks, telling it once, and keeps the rest", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        messages: {
          fr: async () => ({
            ...FR,
            "shop.greet": "Bonjour, {nom}",
            "shop.nothing": "x",
          }),
        },
      });
      await i18n.ready("fr");
      const fr = i18n.forLocale("fr");
      expect(fr.t(SHOP.greet, { name: "Ada" })).toBe("Hello, Ada");
      expect(fr.t(SHOP.hello)).toBe("Bonjour");
      await i18n.refresh("fr");
    });
    expect(seen).toEqual([
      "createI18n: the loaded fr message shop.greet is not used: it names {nom}, which the English message does not have",
      "createI18n: the loaded fr message shop.nothing is not used: there is no message with this key",
    ]);
  });

  it("refuses a plural without a category its locale uses", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        messages: {
          pl: async () => ({
            "shop.items": "{count, plural, one {# rzecz} other {# rzeczy}}",
          }),
        },
      });
      await i18n.ready("pl");
      expect(i18n.forLocale("pl").t(SHOP.items, { count: 2 })).toBe("2 items");
    });
    expect(seen).toEqual([
      'createI18n: the loaded pl message shop.items is not used: {count, plural} has no "few", "many" branch, which pl uses',
    ]);
  });

  it("gives up on a slow load at cache.timeoutMs, and the code's messages win over it", async () => {
    const { seen } = await warnings(async () => {
      const i18n = createI18n({
        catalogues: [SHOP],
        messages: {
          fr: () => new Promise<never>(() => {}),
          "fr-CA": { "shop.hello": "Allô" },
        },
        cache: { timeoutMs: 30 },
      });
      await expect(i18n.ready("fr", { timeoutMs: 1_000 })).resolves.toBe(
        undefined as never,
      );
      expect(i18n.forLocale("fr-CA").t(SHOP.hello)).toBe("Allô");
      expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Hello");
    });
    expect(seen).toEqual([
      "createI18n: the messages of fr did not load; the text falls back",
    ]);
  });

  it("serves a stale copy while one reload runs", async () => {
    let round = 0;
    let release!: () => void;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async () => {
          round++;
          if (round === 2) await new Promise<void>((r) => (release = r));
          return { "shop.hello": round === 1 ? "Bonjour" : "Salut" };
        },
      },
      cache: { ttl: 20 },
    });
    await i18n.ready("fr");
    await sleep(30);
    const fr = i18n.forLocale("fr"); // stale: the reload starts
    i18n.forLocale("fr");
    expect(fr.t(SHOP.hello)).toBe("Bonjour");
    expect(round).toBe(2);
    const changed = nextChange(i18n);
    release();
    await changed;
    expect(fr.t(SHOP.hello)).toBe("Salut");
    i18n.close();
  });

  it("reloads every source on refreshInterval, and close() stops it", async () => {
    let calls = 0;
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async () => {
          calls++;
          return FR;
        },
      },
      cache: { refreshInterval: 15 },
    });
    await sleep(70);
    i18n.close();
    const atClose = calls;
    expect(atClose).toBeGreaterThanOrEqual(2);
    await sleep(50);
    expect(calls).toBe(atClose);
  });

  it("is aborted by close()", async () => {
    let signal: AbortSignal | undefined;
    const i18n = createI18n({
      messages: {
        fr: (_lang, helpers) => {
          signal = helpers.signal;
          return new Promise(() => {});
        },
      },
    });
    i18n.forLocale("fr");
    await sleep(1);
    expect(signal?.aborted).toBe(false);
    i18n.close();
    expect(signal?.aborted).toBe(true);
  });

  it("reads the store's copy first, and writes each load to it", async () => {
    const store = memoryStore();
    const first = createI18n({
      catalogues: [SHOP],
      messages: { fr: async () => FR },
      cache: { store },
    });
    await first.ready("fr");
    await sleep(1);
    let called = false;
    const second = createI18n({
      catalogues: [SHOP],
      messages: {
        fr: async () => {
          called = true;
          return {};
        },
      },
      cache: { store },
    });
    await second.ready("fr");
    expect(called).toBe(false);
    expect(second.forLocale("fr").t(SHOP.hello)).toBe("Bonjour");
  });

  it("tells subscribers once per change, and stops when asked", async () => {
    const seen: string[] = [];
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["fr", "fr-CA"],
      messages: { fr: async () => FR },
    });
    const stop = i18n.subscribe((locale) => seen.push(locale));
    i18n.forLocale("fr-CA");
    await i18n.ready("fr");
    expect(seen.sort()).toEqual(["fr", "fr-CA"]);
    stop();
    await i18n.refresh();
    expect(seen).toHaveLength(2);
  });

  it("negative control: without a source the text stays English", async () => {
    const i18n = createI18n({ catalogues: [SHOP], locales: ["fr"] });
    await i18n.ready("fr");
    expect(i18n.forLocale("fr").t(SHOP.hello)).toBe("Hello");
  });
});

describe("ready()", () => {
  it("rejects only when its timeout passes", async () => {
    const i18n = createI18n({
      catalogues: [SHOP],
      messages: { fr: () => new Promise<never>(() => {}) },
      cache: { timeoutMs: 10_000 },
    });
    await expect(i18n.ready("fr", { timeoutMs: 20 })).rejects.toThrow(
      "createI18n: fr was not ready within 20 ms",
    );
    i18n.close();
  });
});
