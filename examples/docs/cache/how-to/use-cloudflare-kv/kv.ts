import { cloudflareKvDriver, createCache } from "@bunnery/cache";

const endpoint = Bun.env.CACHE_WORKER_URL;
const apiToken = Bun.env.CACHE_PROXY_TOKEN;
if (!endpoint || !apiToken) {
  throw new Error("Set CACHE_WORKER_URL and CACHE_PROXY_TOKEN");
}

interface Schema {
  [key: `flags:${string}`]: Record<string, boolean>;
}

// Through the Worker: no request limit, and changes show
// sooner than through Cloudflare's REST API.
const cache = createCache<Schema>({
  driver: cloudflareKvDriver({
    endpoint, // https://app-cache.<you>.workers.dev
    apiToken, // the Worker's secret
    namespaceId: "CACHE_KV", // the binding's name
  }),
  ttl: 300_000, // five minutes
});

const flags = { newCheckout: true, darkMode: false };
await cache.set("flags:shop", flags, { tags: ["flags"] });
const read = await cache.get("flags:shop");
console.log(`Flags: ${JSON.stringify(read)}`);

// A stamp per tag: other servers see it within a minute.
await cache.invalidateTags(["flags"]);
const after = await cache.get("flags:shop");
console.log(`After clearing flags: ${after ? "kept" : "nothing"}`);

await cache.close();
