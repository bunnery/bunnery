import { BunHttpAdapter } from "@bunnery/common";

// The data API the page reads, counting its requests.
export const api = new BunHttpAdapter();
export const served = { count: 0 };
api.get("/api/loaves", (_req, res) => {
  served.count += 1;
  res.json([
    { name: "rye", price: 450 },
    { name: "spelt", price: 520 },
  ]);
});
