import { createCache, mysqlDriver } from "@bunnery/cache";

const url = Bun.env.MYSQL_URL;
if (!url) throw new Error("Set MYSQL_URL to your MySQL server");

interface Schema {
  [key: `price:${string}`]: string;
  [key: `views:${string}`]: number;
}

// What each of your servers does: the same database, and a
// copy of what it read in its own memory.
function openCache() {
  return createCache<Schema>({
    driver: mysqlDriver({ url }), // or mariadbDriver({ url })
    l1: true, // a memory copy, kept in step through a table
    ttl: 60_000,
  });
}

const serverA = openCache();
const serverB = openCache();

await serverA.set("price:tea", "2.50");
console.log(`Server B reads: ${await serverB.get("price:tea")}`);

// Server A changes it. B hears of it within a quarter second.
await serverA.set("price:tea", "2.75");
await Bun.sleep(500);
const after = await serverB.get("price:tea");
console.log(`After the change, B reads: ${after}`);

// Both servers count into one row, added in the database.
await serverA.delete("views:home");
const views = [serverA, serverB].flatMap((server) =>
  Array.from({ length: 50 }, () => server.increment("views:home")),
);
await Promise.all(views);
console.log(`Views: ${await serverA.get("views:home")}`);

await serverA.deleteMany(["price:tea", "views:home"]);
await Promise.all([serverA.close(), serverB.close()]);
