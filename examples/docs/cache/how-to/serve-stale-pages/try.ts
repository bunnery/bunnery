const base = "http://localhost:3000";

async function get(path: string) {
  const started = performance.now();
  const response = await fetch(`${base}${path}`);
  const body = await response.text();
  const ms = performance.now() - started;
  const wait = ms < 200 ? "at once" : "after a wait";
  const cache = response.headers.get("x-cache");
  return `${response.status} ${cache} ${wait}: ${body}`;
}
const service = (state: string) =>
  fetch(`${base}/service?state=${state}`, { method: "POST" });

console.log("Stale-while-revalidate");
console.log(`  ${await get("/news")}`);
console.log(`  ${await get("/news")}`);
await Bun.sleep(1_100); // the page goes stale
console.log(`  ${await get("/news")}`);
await Bun.sleep(700); // the background refresh ends
console.log(`  ${await get("/news")}`);

console.log("Stale-if-error");
console.log(`  ${await get("/prices")}`);
await Bun.sleep(1_100);
await service("down");
console.log(`  ${await get("/prices")}`);
await service("slow");
console.log(`  ${await get("/prices")}`);
await service("up");
console.log(`  ${await get("/prices")}`);
