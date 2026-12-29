import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

export const app = new BunHttpAdapter();

const Loaf = z.object({ name: z.string(), price: z.number() });
const menu = [{ name: "rye", price: 450 }];

// For the customer site.
app.get(
  "/api/menu",
  validate({}, { responses: { 200: z.array(Loaf) } }),
  (_req, res) => res.json(menu),
);

// For the back office only.
app.put(
  "/api/admin/prices/:name",
  validate(
    {
      params: z.object({ name: z.string() }),
      body: z.object({ price: z.number().int().min(1) }),
    },
    { responses: { 200: Loaf, 404: z.object({ error: z.string() }) } },
  ),
  (req, res) => {
    const loaf = menu.find((one) => one.name === req.params.name);
    if (!loaf) return res.status(404).json({ error: "No such loaf" });
    loaf.price = req.body.price;
    res.json(loaf);
  },
);
