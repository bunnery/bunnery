import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

// Each route fails a set number of times, then answers.
const calls = new Map<string, number>();
function failFirst(path: string, times: number) {
  const seen = (calls.get(path) ?? 0) + 1;
  calls.set(path, seen);
  console.log(`server: ${path} attempt ${seen}`);
  return seen <= times;
}

// Down twice, then back.
app.get("/menu", (_req, res) => {
  if (failFirst("/menu", 2)) return res.sendStatus(503);
  res.json({ loaves: ["rye", "spelt"] });
});

// Busy: try again in one second.
app.get("/stock", (_req, res) => {
  if (failFirst("/stock", 1)) {
    return res.set("Retry-After", "1").sendStatus(429);
  }
  res.json({ rye: 12 });
});

// A POST that may already have run: never retried unasked.
app.post("/orders", (req, res) => {
  const key = req.get("idempotency-key");
  const name = key ? `/orders (key ${key})` : "/orders";
  if (failFirst(name, 1)) return res.sendStatus(503);
  res.status(201).json({ id: "ord_1" });
});
