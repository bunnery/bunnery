import { cache } from "./cache";

// Add 500 page views, one at a time.
for (let i = 0; i < 500; i++) await cache.increment("views:home");
await cache.close();
