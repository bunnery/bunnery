import { Database } from "bun:sqlite";
import { createCache, sqliteDriver } from "@kingsleyweb/bun-cache";

const cache = createCache({
  driver: sqliteDriver({ path: "cache.db" }),
  ttl: 60_000,
  encrypt: {
    keys: [{ id: "2026-12", key: Bun.env.CACHE_KEY ?? "" }],
  },
});

await cache.set("user:42", { email: "ada@example.com" });
console.log("Read back:", await cache.get("user:42"));
await cache.close();

// Look at the stored bytes, as someone with a copy would.
const db = new Database("cache.db", { readonly: true });
const query = db.query("SELECT v FROM bun_cache_entries");
const row = query.get() as { v: Uint8Array };
const stored = new TextDecoder().decode(row.v);
const visible = stored.includes("ada@example.com");
console.log("Email visible in the file:", visible);
db.close();
