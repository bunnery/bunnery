import { BunHttpAdapter, cacheControl } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";

const cache = createCache({
  driver: memoryDriver(),
  namespace: "http",
  ttl: 30_000, // for a route that says nothing
});
// Each route's own Cache-Control decides, else the cache's ttl.
const pages = cacheResponse(cache, { ttl: "headers-or-cache" });

const app = new BunHttpAdapter();
let builds = 0;
function page(name: string) {
  builds++;
  return `${name} (build ${builds})`;
}

// cacheControl() goes after the cache, so its header is stored too.
app.get("/news", pages, cacheControl({ sMaxAge: 60 }), (req, res) => {
  res.send(page("news"));
});
app.get("/scores", pages, cacheControl({ maxAge: 1 }), (req, res) => {
  res.send(page("scores"));
});
app.get("/about", pages, (req, res) => {
  res.send(page("about"));
});
app.get("/account", pages, cacheControl({ private: true }), (req, res) => {
  res.send(page("account"));
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
