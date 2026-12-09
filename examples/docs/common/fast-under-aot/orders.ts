import { BunHttpAdapter } from "@bunnery/common";

interface Order {
  id: number;
  customer: string;
  total: number;
}

// Orders the app creates itself.
const first: Order = { id: 1, customer: "ada", total: 12 };
const orders: Order[] = [first];

const app = new BunHttpAdapter();

app.post("/orders", (req, res) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  // Copy the parsed body into an Order where it enters,
  // because it joins the orders the app made itself.
  const order: Order = {
    id: orders.length + 1,
    customer: String(raw.customer),
    total: Number(raw.total),
  };
  orders.push(order);
  res.status(201).json(order);
});

app.get("/orders/total", (_req, res) => {
  let total = 0;
  for (const order of orders) total += order.total;
  res.json({ count: orders.length, total });
});

await app.fetch("/orders", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ customer: "bob", total: "30" }),
});
const response = await app.fetch("/orders/total");
console.log(await response.json());
