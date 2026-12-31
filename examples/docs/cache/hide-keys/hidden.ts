import { Database } from "bun:sqlite";
import { Buffer } from "node:buffer";
import { rm } from "node:fs/promises";
import { createCache, sqliteDriver } from "@bunnery/cache";

// Two keys of 32 random bytes: one seals values, one hashes names.
// A real app loads both from its secret store, and keeps the names
// key for good: changing it renames everything in the store.
const sealKey = crypto.getRandomValues(new Uint8Array(32));
const namesKey = crypto.getRandomValues(new Uint8Array(32));

interface Profile {
  plan: string;
}

function cacheIn(path: string, hideNames: boolean) {
  return createCache<{ [key: `user:${string}`]: Profile }, `org:${string}`>({
    driver: sqliteDriver({ path }),
    namespace: "tenant-acme",
    encrypt: {
      keys: [{ id: "2026-12", key: sealKey }],
      ...(hideNames ? { hashNames: { key: namesKey } } : {}),
    },
  });
}

// Everything a copy of the database would show: every row, as text.
function dumpOf(path: string) {
  const db = new Database(path, { readonly: true });
  const tables = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )
    .all();
  const rows = tables.flatMap(({ name }) =>
    db.query(`SELECT * FROM "${name}"`).values(),
  );
  db.close();
  const text = (
    cell: string | number | bigint | boolean | Uint8Array | null,
  ) =>
    cell instanceof Uint8Array
      ? Buffer.from(cell).toString("latin1")
      : String(cell);
  return rows.map((row) => row.map(text).join(" ")).join("\n");
}

for (const hideNames of [false, true]) {
  const path = hideNames ? "hashed.sqlite" : "sealed.sqlite";
  await rm(path, { force: true });
  const cache = cacheIn(path, hideNames);
  await cache.set(
    "user:ada@example.com",
    { plan: "pro" },
    { tags: ["org:acme-corp"] },
  );

  const dump = dumpOf(path);
  const label = hideNames ? "With hashNames" : "Sealed only   ";
  const shows = (text: string) => (dump.includes(text) ? "visible" : "hidden");
  console.log(
    `${label}: e-mail ${shows("ada@example.com")}, tag ${shows("acme-corp")}, tenant ${shows("tenant-acme")}, plan ${shows("pro")}`,
  );

  if (hideNames) {
    // The cache works as before.
    console.log(
      `Read back: ${(await cache.get("user:ada@example.com"))?.plan}`,
    );
    await cache.invalidateTags(["org:acme-corp"]);
    console.log(
      `After invalidating the tag: ${await cache.has("user:ada@example.com")}`,
    );
    // What to search a dump for, when you need to find one entry.
    const names = cache.describeKey("user:ada@example.com", ["org:acme-corp"]);
    console.log(`Stored as a key of ${names.key.length} hex characters`);
  }
}
