import { BunRouter } from "@bunnery/common";

// Mounted at /users/:id, so every route here sees :id.
export const users = new BunRouter<"/users/:id">();

users.get("/", (req, res) => {
  res.json({ user: req.params.id });
});

users.get("/orders/:orderId", (req, res) => {
  const { id, orderId } = req.params;
  res.json({ user: id, order: orderId });
});
