import type { TranslateRequest } from "@bunnery/i18n";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

// One SQLite file, shared by every process on the host. Use the Redis,
// Postgres or MySQL driver for servers on several hosts.
const cache = createCache({
  driver: sqliteDriver({ path: "translations.db" }),
});

let calls = 0;

/** A stand-in for your translator, which counts what it is asked. */
async function translate({ lang, enValue }: TranslateRequest): Promise<string> {
  calls++;
  return `${lang}: ${enValue}`;
}

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "sv"],
  translate,
  cache: { store: cache },
});

await i18n.ready("sv");
console.log(i18n.forLocale("sv").t(SHOP.heading));
console.log(`translator calls: ${calls}`);
i18n.close();
await cache.close();
