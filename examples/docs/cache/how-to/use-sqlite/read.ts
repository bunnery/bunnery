import { cache } from "./cache";

const report = await cache.get("report:today");
console.log(`Read in another process: ${JSON.stringify(report)}`);
await cache.close();
