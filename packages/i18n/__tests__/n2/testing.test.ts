/**
 * The `./testing` entry: the fake translator passes the translator
 * conformance suite, a translator that breaks an argument fails it (run in
 * a process of its own, the negative control), and the stores (`memoryStore`
 * and a `@bunnery/cache` cache, on memory and on Redis when
 * `BUN_CACHE_TEST_REDIS_URL` is set) keep what an instance needs of them.
 */
import type { I18nStore } from "../../lib/index";
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createCache, memoryDriver, redisDriver } from "@bunnery/cache";
import { createI18n } from "../../lib/index";
import {
  fakeTranslator,
  memoryStore,
  runTranslatorConformance,
} from "../../lib/testing/index";
import { SHOP, recorder, sleep } from "./helpers";

runTranslatorConformance(fakeTranslator());
runTranslatorConformance(async (request) => {
  if (request.signal.aborted) throw new Error("aborted");
  return `de: ${request.enValue}`;
}, "de");

const ROOT = join(import.meta.dir, "../..");
const DIR = join(
  ROOT,
  "node_modules/.cache",
  `conformance-${process.pid}-${Date.now()}`,
);
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("the conformance suite", () => {
  it("negative control: fails a translator that renames an argument, and one that ignores an aborted signal", async () => {
    mkdirSync(DIR, { recursive: true });
    const file = join(DIR, "broken.test.ts");
    await Bun.write(
      file,
      `import { runTranslatorConformance } from ${JSON.stringify(join(ROOT, "lib/testing/index.ts"))};
runTranslatorConformance({ name: "broken", translate: async (r) => r.enValue.replace("{name}", "{nom}") });
`,
    );
    const child = Bun.spawn([process.execPath, "test", file], {
      cwd: DIR,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const text = out + err;
    expect(code).not.toBe(0);
    expect(text).toContain(
      "(fail) the broken translator > translates argument text into fr, keeping its ICU",
    );
    expect(text).toContain(
      "(fail) the broken translator > rejects a request whose signal is aborted",
    );
    // Plain text, the plural and the tag pass: the suite fails only what is broken.
    expect(text).toContain(" 3 pass\n 3 fail");
  }, 60_000);
});

/** What an instance needs of a store: a value back as set, nothing for a missing key, and a ttl that expires. */
function storeConformance(
  name: string,
  make: () => Promise<{ store: I18nStore; close: () => Promise<void> }>,
): void {
  describe(`the store: ${name}`, () => {
    it("gives back what was set, and nothing for a key never set", async () => {
      const { store, close } = await make();
      const record = {
        value: "fr: Hello",
        source: "machine",
        translator: "fake",
        at: 1,
      };
      await store.set("i18n:mt:fr:0123456789abcdef", record, { ttl: 60_000 });
      expect(await store.get("i18n:mt:fr:0123456789abcdef")).toEqual(record);
      expect(
        (await store.get("i18n:mt:fr:ffffffffffffffff")) ?? undefined,
      ).toBeUndefined();
      await close();
    });

    it("forgets a value after its ttl", async () => {
      const { store, close } = await make();
      await store.set(
        "i18n:src:fr",
        { messages: {}, etag: null, at: 1 },
        { ttl: 50 },
      );
      await sleep(120);
      expect((await store.get("i18n:src:fr")) ?? undefined).toBeUndefined();
      await close();
    });

    it("shares machine translations between two instances", async () => {
      const { store, close } = await make();
      const first = recorder();
      await createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: first.many,
        cache: { store },
      }).ready("fr");
      const second = recorder();
      const again = createI18n({
        catalogues: [SHOP],
        locales: ["fr"],
        translate: second.many,
        cache: { store },
      });
      await again.ready("fr");
      expect(first.calls).toHaveLength(5);
      expect(second.calls).toHaveLength(0);
      expect(again.forLocale("fr").t(SHOP.hello)).toBe("fr: Hello");
      await close();
    });
  });
}

storeConformance("memoryStore", async () => ({
  store: memoryStore(),
  close: async () => {},
}));
storeConformance("a @bunnery/cache cache on memory", async () => {
  const cache = createCache({ driver: memoryDriver() });
  return { store: cache, close: () => cache.close() };
});

const REDIS =
  process.env.BUN_CACHE_TEST_REDIS_URL ?? process.env.BUN_JOBS_TEST_REDIS_URL;
if (REDIS === undefined) {
  describe.skip("the store: a @bunnery/cache cache on Redis (set BUN_CACHE_TEST_REDIS_URL)", () => {
    it("is skipped", () => {});
  });
} else {
  storeConformance("a @bunnery/cache cache on Redis", async () => {
    const cache = createCache({
      driver: redisDriver({
        url: REDIS,
        prefix: `i18n-test-${process.pid}-${Date.now()}:`,
      }),
    });
    return { store: cache, close: () => cache.close() };
  });
}

describe("fakeTranslator", () => {
  it("answers with the English behind its locale, or what it is given", async () => {
    const signal = new AbortController().signal;
    const plain = fakeTranslator();
    const own = fakeTranslator((request) => request.enValue.toUpperCase());
    const ask = { lang: "fr", message: "a.b", enValue: "Hi {name}", signal };
    expect(typeof plain === "object" && (await plain.translate(ask))).toBe(
      "fr: Hi {name}",
    );
    expect(
      typeof own === "object" && (await own.translateMany!([ask, ask])),
    ).toEqual(["HI {NAME}", "HI {NAME}"]);
  });
});
