import { createCache, memoryDriver } from "@bunnery/cache";

interface Order {
  id: number;
  placedAt: Date;
  items: Map<string, number>;
}
const order: Order = {
  id: 7,
  placedAt: new Date("2026-12-24T09:30:00Z"),
  items: new Map([["tea", 2]]),
};

// 1. "structured", the default: Dates, Maps and the rest come back as they were.
const structured = createCache<{ order: Order }>({ driver: memoryDriver() });
await structured.set("order", order);
const a = await structured.get("order");
console.log(
  `structured: placedAt is a Date: ${a?.placedAt instanceof Date}, tea: ${a?.items.get("tea")}`,
);

// 2. "json": readable by any language, for JSON values. Store what JSON
//    keeps: with an Order schema, set() would refuse the Date and the Map.
interface OrderJson {
  id: number;
  placedAt: string;
  items: Record<string, number>;
}
const json = createCache<{ order: OrderJson }>({
  driver: memoryDriver(),
  codec: "json",
});
await json.set("order", {
  id: order.id,
  placedAt: order.placedAt.toISOString(),
  items: Object.fromEntries(order.items),
});
const b = await json.get("order");
console.log(`json: placedAt "${b?.placedAt}", tea: ${b?.items.tea}`);

// 3. "raw": bytes stored as they are, an image or a file.
const raw = createCache<{ [key: `thumb:${number}`]: Uint8Array }>({
  driver: memoryDriver(),
  codec: "raw",
});
await raw.set("thumb:7", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
const c = await raw.get("thumb:7");
const head = Array.from(c ?? [], (byte) => byte.toString(16)).join(" ");
console.log(`raw: ${c?.length} bytes: ${head}`);

// 4. Limits: a value over maxEntryBytes is not stored, and set says so.
const small = createCache<{ [key: string]: string }>({
  driver: memoryDriver(),
  maxEntryBytes: 1024,
  compress: false,
});
small.on("oversize", (event) => console.log(`oversize: ${event.key}`));
console.log(
  `stored a 2 KiB value: ${await small.set("report", "x".repeat(2048))}`,
);
// A key over maxKeyLength is stored as a hash, and still works.
const longKey = `search:${"q".repeat(300)}`;
await small.set(longKey, "results");
console.log(`long key read back: ${await small.get(longKey)}`);
console.log(`stored as: ${small.describeKey(longKey).key.slice(0, 1)}…`);
