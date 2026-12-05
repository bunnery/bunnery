import { createCache, memoryDriver } from "@kingsleyweb/bun-cache";

const cache = createCache<Record<string, string>>({
  driver: memoryDriver(),
  ttl: 60 * 60 * 1_000,
});

// Stands in for your database.
const titles = new Map([
  [1, "First draft"],
  [2, "Second post"],
]);

// The home page shows every title: it takes every tag.
function homePage() {
  const tags = [...titles.keys()].map((id) => `post:${id}`);
  return cache.getOrSet(
    "page:home",
    () => {
      console.log("  (building the home page)");
      return [...titles.values()].join(" | ");
    },
    { tags },
  );
}

async function renamePost(id: number, title: string) {
  titles.set(id, title); // 1. change the database
  await cache.invalidateTags([`post:${id}`]); // 2. forget
}

console.log(await homePage());
console.log(await homePage());
await renamePost(1, "Final title");
console.log(await homePage());

await cache.close();
