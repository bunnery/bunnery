import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { z } from "zod";

const publicKeys = Bun.env.ENCRYPTION_PUBLIC_KEY!;
const encryptor = createEncryptor({ publicKeys });

// Each reply as it came over the wire, still sealed.
const wire: Headers[] = [];
const secureFetch = encryptedFetch(encryptor, {
  fetch: async (request) => {
    const response = await fetch(request);
    wire.push(response.headers);
    return response;
  },
});
const api = "http://localhost:3000/api";
const orders = `${api}/orders`;

const Prices = z.object({ run: z.number() });

// A browser on the shop asks first, in plain text.
const preflight = await fetch(orders, {
  method: "OPTIONS",
  headers: {
    origin: "https://shop.example.com",
    "access-control-request-method": "POST",
    "access-control-request-headers": "content-type",
  },
});
console.log("Preflight:", preflight.status);

// The third order in a minute is refused by the limit.
const order = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ sku: "tea" }),
};
for (let i = 1; i <= 3; i++) {
  const response = await secureFetch(orders, order);
  const { status, encrypted } = response;
  const sealed = `encrypted: ${encrypted}`;
  console.log(`Order ${i}: ${status}, ${sealed}`);
}

// The second price list comes from the cache.
for (let i = 1; i <= 2; i++) {
  const response = await secureFetch(`${api}/prices`, {
    headers: { "accept-encoding": "gzip" },
  });
  const { run } = Prices.parse(await response.json());
  console.log(`Prices ${i}: from run ${run}`);
  await Bun.sleep(100); // the cache writes just after
}

const last = wire.at(-1)!;
const encoding = last.get("content-encoding");
console.log("Compressed:", encoding !== null);
console.log("Cache-Control:", last.get("cache-control"));
