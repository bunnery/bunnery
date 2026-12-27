import { BunHttpAdapter } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { addCacheTags, cacheResponse } from "@bunnery/cache/http";
import { purgeByTags, tagHeader } from "./purge";

export const cache = createCache({ driver: memoryDriver(), namespace: "http" });
const pages = cacheResponse(cache, {
  ttl: 60_000,
  surrogateKeys: tagHeader, // send each answer's tags to the CDN
});

// Each invalidation purges the CDN by the same tags, once.
cache.on("invalidate", ({ tags }) => {
  void (async () => {
    try {
      await purgeByTags(tags);
    } catch (error) {
      console.error("The CDN purge failed", error);
    }
  })();
});

const posts = new Map([["7", "Hello from Lagos"]]);
export const app = new BunHttpAdapter();

app.get("/posts/:id", pages, (req, res) => {
  const id = String(req.params.id);
  addCacheTags(res, `post:${id}`);
  res.setHeader("Cache-Control", "s-maxage=300"); // what the CDN keeps
  res.send(posts.get(id) ?? "No such post");
});

app.post("/posts/:id", async (req, res) => {
  const id = String(req.params.id);
  posts.set(id, "Hello from Abuja"); // the edit
  await cache.invalidateTags([`post:${id}`]);
  res.sendStatus(204);
});
