import { createCache, mongoDriver } from "@bunnery/cache";

const url = Bun.env.MONGODB_URL;
if (!url) throw new Error("Set MONGODB_URL to your MongoDB server");

interface Schema {
  [key: `price:${string}`]: string;
  [key: `views:${string}`]: number;
}

// What each of your servers does: the same database, and a
// copy of what it read in its own memory.
function openCache() {
  return createCache<Schema>({
    driver: mongoDriver({ url }),
    l1: true, // a memory copy, kept in step by the bus
    ttl: 60_000,
  });
}

const serverA = openCache();
const serverB = openCache();

await serverA.set("price:tea", "2.50", { tags: ["menu"] });
console.log(`Server B reads: ${await serverB.get("price:tea")}`);

// Server A clears the menu. B drops its copy too.
await serverA.invalidateTags(["menu"]);
await Bun.sleep(500);
const after = await serverB.get("price:tea");
console.log(`After clearing the menu, B reads: ${after ?? "nothing"}`);

// Both servers count into one document, added on the server.
await serverA.delete("views:home");
const views = [serverA, serverB].flatMap((server) =>
  Array.from({ length: 50 }, () => server.increment("views:home")),
);
await Promise.all(views);
console.log(`Views: ${await serverA.get("views:home")}`);

await serverA.delete("views:home");
await Promise.all([serverA.close(), serverB.close()]);
