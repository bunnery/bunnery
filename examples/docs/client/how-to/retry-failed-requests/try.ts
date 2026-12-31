import { createClient } from "@bunnery/client";
import { app } from "./server";

interface Routes {
  "GET /menu": { responses: { 200: { loaves: string[] } } };
  "GET /stock": { responses: { 200: { rye: number } } };
  "POST /orders": {
    body: { loaf: string };
    responses: { 201: { id: string } };
  };
}

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
  // Up to 3 more tries, waiting 100 ms, then 200, then 400.
  retry: { attempts: 3, baseMs: 100, jitter: 0 },
});

const menu = await api.get("/menu");
console.log("menu:", menu.ok ? menu.data.loaves : menu.status);

const started = Date.now();
const stock = await api.get("/stock");
const waited = Date.now() - started >= 1000;
console.log("stock:", stock.ok && stock.data.rye, "waited 1s:", waited);

const body = { loaf: "rye" };
const once = await api.post("/orders", { body });
console.log("order:", once.status);

// With a key, the server can run it once, so it is retried.
const keyed = await api.post("/orders", {
  body,
  idempotencyKey: "order-2026-42",
});
console.log("keyed order:", keyed.status);
