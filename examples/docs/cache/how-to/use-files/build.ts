import { cache } from "./cache";

// The report takes half a second to build.
let built = false;
async function buildReport() {
  built = true;
  await Bun.sleep(500);
  return "Sales: 42 orders";
}

// lock: true makes one process build while the others wait.
const report = await cache.getOrSet("report:today", buildReport, {
  lock: true,
});
console.log(built ? `built: ${report}` : `waited: ${report}`);
await cache.close();
