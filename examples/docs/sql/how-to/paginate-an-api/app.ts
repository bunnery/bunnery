import { BunHttpAdapter, ConfigError } from "@bunnery/common";
import { listOrders } from "./orders";

export const app = new BunHttpAdapter();

app.get("/shops/:shop/orders", async (req, res) => {
  const cursor = req.query.cursor;
  try {
    const page = await listOrders(
      req.params.shop,
      typeof cursor === "string" ? cursor : undefined,
    );
    res.json(page);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    res.status(400).json({ error: "That cursor is not valid here" });
  }
});
