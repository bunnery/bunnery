/**
 * Compile-time guarantees of the root entry, checked by `bun run check`
 * (`bun test` never reads a `*.type-test.ts`). Each `@ts-expect-error` is a
 * negative control: it fails the check if the line beneath it compiles.
 */
import type { Cache, CacheValue } from "@bunnery/cache";
import type { I18nStore, LocaleText } from "../lib/index";
import { createCache, memoryDriver } from "@bunnery/cache";
import { createI18n, defineMessages } from "../lib/index";

const CHECKOUT = defineMessages("checkout", {
  total: "Total: {amount, number}",
  items: "{count, plural, one {# item} other {# items}}",
  state: "{state, select, open {Open} closed {Closed} other {Unknown}}",
  at: "Placed {when, date, medium}",
  terms: "Read the <link>terms</link>, {name}.",
  hello: "Hello",
});

/** Whether two types are the same. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

// The entry carries its full key and English as literal types.
export const _key: Equal<typeof CHECKOUT.items.key, "checkout.items"> = true;

const i18n = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: { "checkout.total": "Total : {amount, number}" },
    // @ts-expect-error a key no catalogue has
    de: { "checkout.totl": "Summe" },
  },
});

const fr: LocaleText = i18n.forLocale("fr");

export const a: string = fr.t(CHECKOUT.items, { count: 3 });
export const b: string = fr.t(CHECKOUT.hello);
export const c: string = fr.t(CHECKOUT.state, { state: "open" });
export const d: string = fr.t(CHECKOUT.at, { when: new Date() });
export const e: string = fr.t("checkout.items", { count: 3 });
// A select with `other` takes any string.
export const f: string = fr.t(CHECKOUT.state, { state: "archived" });

// @ts-expect-error a count is a number
fr.t(CHECKOUT.items, { count: "3" });
// @ts-expect-error a misspelled argument
fr.t(CHECKOUT.total, { amont: 1 });
// @ts-expect-error a missing argument
fr.t(CHECKOUT.total);
// @ts-expect-error a message with no argument takes none
fr.t(CHECKOUT.hello, { x: 1 });

export const g: (string | { a: readonly (string | { a: unknown })[] })[] =
  fr.rich(CHECKOUT.terms, {
    name: "Ada",
    link: (children) => ({ a: children }),
  });
// @ts-expect-error a rich call needs a renderer for each tag
fr.rich(CHECKOUT.terms, { name: "Ada" });

/** A node a renderer makes, for the inference checks below. */
interface Element {
  readonly tag: string;
  readonly children: readonly (string | Element)[];
}
const anchor = (children: readonly (string | Element)[]): Element => ({
  tag: "a",
  children,
});
// A typed renderer gives the node type: no annotation on the result.
export const linked = fr.rich(CHECKOUT.terms, { name: "Ada", link: anchor });
export const h: Equal<typeof linked, (string | Element)[]> = true;
const markdown = (words: readonly string[]): string =>
  `[${words.join("")}](/terms)`;
export const text = fr.rich(CHECKOUT.terms, { name: "Ada", link: markdown });
export const i: Equal<typeof text, string[]> = true;
// An inline renderer's content is typed; its result infers no further.
export const j = fr.rich(CHECKOUT.terms, {
  name: "Ada",
  link: (children) => children.length,
});
// @ts-expect-error a renderer must take the text it is given
fr.rich(CHECKOUT.terms, { name: "Ada", link: (n: readonly number[]) => n[0] });

// @ts-expect-error a key the catalogue keeps for itself has no entry
void CHECKOUT.messages.key;

// Sources: a function answering an object, JSON, a Response or notModified.
export const withSources = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: async (lang, { english, translate, signal, etag }) => {
      void signal;
      void etag;
      return translate(english(), lang);
    },
    de: async () => ({ "checkout.total": "Summe: {amount, number}" }),
    es: async () => '{"checkout.hello": "Hola"}',
    it: async (_lang, { etag }) =>
      fetch("https://example.com/it.json", {
        headers: etag === undefined ? {} : { "if-none-match": etag },
      }),
    pt: async () => ({ notModified: true }) as const,
    // @ts-expect-error a source's key no catalogue has
    nl: async () => ({ "checkout.totl": "x" }),
  },
  translate: async ({ lang, message, enValue, note, signal }) => {
    void [message, note, signal];
    return `${lang}: ${enValue}`;
  },
  cache: { ttl: 60_000, machineTtl: 86_400_000, timeoutMs: 5_000 },
  limits: { concurrency: 2, charactersPerDay: 100_000 },
});

// Sources may answer directly too, as a synchronous `bun:sqlite` query does.
export const withSyncSources = createI18n({
  catalogues: [CHECKOUT],
  messages: {
    fr: () => ({ "checkout.total": "Total : {amount, number}" }),
    es: () => '{"checkout.hello": "Hola"}',
    pt: () => ({ notModified: true }) as const,
    // @ts-expect-error a synchronous source's key no catalogue has
    nl: () => ({ "checkout.totl": "x" }),
    // @ts-expect-error a source answers messages, JSON, a Response or notModified
    de: () => 1,
  },
});

// @ts-expect-error a translator answers a string
createI18n({ translate: async () => 1 });

// A store's results are taken from the store: a @bunnery/cache cache, and
// a hand-written one.
/** What an `I18nStore` parameter infers from `store`. */
function storeResults<TGet, TSet>(
  store: I18nStore<TGet, TSet>,
): { readonly get: TGet; readonly set: TSet } {
  void store;
  return { get: undefined!, set: undefined! };
}
const cache = createCache({ driver: memoryDriver() });
const typedCache: Cache = cache;
export const fromCache = storeResults(typedCache);
export const _cacheInferredGet: Equal<
  typeof fromCache.get,
  CacheValue | undefined
> = true;
export const _cacheInferredSet: Equal<typeof fromCache.set, boolean> = true;

const kept = new Map<string, string>();
const handWritten = {
  get: async (key: string): Promise<string | undefined> => kept.get(key),
  set: async <TValue>(key: string, value: TValue): Promise<void> => {
    kept.set(key, JSON.stringify(value));
  },
};
export const fromHand = storeResults(handWritten);
export const _handInferredGet: Equal<typeof fromHand.get, string | undefined> =
  true;
export const _handInferredSet: Equal<typeof fromHand.set, void> = true;

// Both are an instance's store, and a bare `I18nStore` still takes both.
export const withCacheStore = createI18n({ cache: { store: cache } });
export const withHandStore = createI18n({ cache: { store: handWritten } });
export const _bare: readonly I18nStore[] = [cache, handWritten];

const numberKeyed = {
  get: async (key: number) => key,
  set: handWritten.set,
};
// @ts-expect-error a store's get takes the key as a string
createI18n({ cache: { store: numberKeyed } });
// @ts-expect-error a store has a set
createI18n({ cache: { store: { get: handWritten.get } } });
