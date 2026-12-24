// Probe: a @bunnery/cache cache fits the structural store the plan proposes,
// with no import of @bunnery/cache in @bunnery/i18n. Checked with `bun check`;
// the negative control is the commented line, which must fail when uncommented.
import { createCache, memoryDriver } from "@bunnery/cache";

/** The store shape the plan proposes (§6.5). */
interface I18nStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ttl?: number | null }): Promise<unknown>;
}

const cache = createCache({ driver: memoryDriver(), ttl: 60_000 });
export const store: I18nStore = cache;
await store.set("i18n:fr:abc", { value: "Bonjour", source: "machine" }, { ttl: 1000 });
console.log(await store.get("i18n:fr:abc"));
// export const wrong: I18nStore = { get: async () => 1 }; // negative control: TS2741
await cache.close?.();
