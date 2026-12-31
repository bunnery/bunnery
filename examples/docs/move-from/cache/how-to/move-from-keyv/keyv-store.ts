import { createCache, sqliteDriver } from "@bunnery/cache";
import { toKeyvStore } from "@bunnery/cache/keyv";
import { Keyv } from "keyv";

// Keyv's API, with @bunnery/cache's SQLite driver underneath.
const cache = createCache({ driver: sqliteDriver({ path: "cache.sqlite" }) });
const sessions = new Keyv({ store: toKeyvStore(cache), namespace: "sessions" });

await sessions.set("abc", { user: "ada" }, 60_000);
console.log(JSON.stringify(await sessions.get("abc")));

await sessions.disconnect(); // closes the cache too
