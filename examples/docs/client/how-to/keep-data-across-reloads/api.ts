import { BunHttpAdapter } from "@bunnery/common";

// The API the page reads, counting its requests.
export const app = new BunHttpAdapter();
export const served = { count: 0 };
app.get("/api/recipes", (_req, res) => {
  served.count += 1;
  res.json([{ id: 1, name: "rye sourdough" }]);
});
