import { cache, reprice } from "./shop";

await reprice("Rice", 1_500);
console.log("Rice now costs 1500.");

await cache.close();
