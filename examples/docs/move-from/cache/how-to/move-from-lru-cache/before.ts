import { LRUCache } from "lru-cache";

async function loadPage(path: string) {
  console.log(`Building ${path}`);
  await Bun.sleep(100);
  return `<h1>${path}</h1>`;
}

const pages = new LRUCache<string, string>({
  max: 2, // entries
  maxSize: 1 << 20, // bytes, with sizeCalculation
  sizeCalculation: (html) => html.length,
  ttl: 60_000,
  fetchMethod: (path) => loadPage(path),
});

for (const path of ["/", "/", "/about", "/blog", "/"]) {
  console.log(await pages.fetch(path));
}
