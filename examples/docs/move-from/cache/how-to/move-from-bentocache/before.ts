import { BentoCache, bentostore } from "bentocache";
import { memoryDriver } from "bentocache/drivers/memory";

// The prices service: it counts its builds, and can go down.
let builds = 0;
let serviceUp = true;
async function loadPrices() {
  builds += 1;
  await Bun.sleep(50);
  if (!serviceUp) throw new Error("the prices service is down");
  return `prices v${builds}`;
}

const bento = new BentoCache({
  default: "app",
  stores: {
    app: bentostore().useL1Layer(memoryDriver({ maxItems: 1_000 })),
  },
});

const prices = () =>
  bento.getOrSet({
    key: "prices",
    factory: loadPrices,
    ttl: "100ms",
    grace: "1h", // keep serving the old value for an hour
    tags: ["catalog"],
  });

console.log(`First read: ${await prices()}`);

// 1. Past its ttl: the old value at once, a build behind it.
await Bun.sleep(150);
console.log(`Stale read: ${await prices()}`);
await Bun.sleep(100);
console.log(`A moment later: ${await prices()}`);

// 2. The service goes down: the last value is kept.
serviceUp = false;
await Bun.sleep(150);
console.log(`Service down: ${await prices()}`);
await Bun.sleep(100);
console.log(`Still down: ${await prices()}`);

await bento.disconnect();
