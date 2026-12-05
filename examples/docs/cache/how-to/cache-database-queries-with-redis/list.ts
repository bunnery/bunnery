import { cache, productsUnder } from "./shop";

const products = await productsUnder(2_000);
const names = products.map((p) => `${p.name} ${p.price}`);
console.log(`Under 2000: ${names.join(", ")}`);

await cache.close();
