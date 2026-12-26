import { cache } from "./cache";

await cache.set("report:today", { orders: 42, total: 1_250 });
console.log("Stored today's report");
await cache.close();
