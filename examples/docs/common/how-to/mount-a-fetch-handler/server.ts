import { BunHttpAdapter } from "@bunnery/common";
import { Hono } from "hono";

const partner = new Hono().basePath("/partner");

partner.get("/status", (c) => c.json({ from: "hono" }));
partner.post("/orders", async (c) => {
  const order = await c.req.json<{ item: string }>();
  return c.json({ received: order.item }, 201);
});

const app = new BunHttpAdapter();

app.get("/", (req, res) => {
  res.json({ from: "bunnery" });
});

app.use("/partner", async (req, res) => {
  res.send(await partner.fetch(req.webRequest()));
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
