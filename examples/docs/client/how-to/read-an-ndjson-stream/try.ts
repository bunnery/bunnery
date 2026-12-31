import type { RouteManifest } from "@bunnery/client";
import { createClient, ValidationError } from "@bunnery/client";
import { z } from "zod";
import { app } from "./server";

const Order = z.object({ id: z.number(), loaf: z.string() });
type OrderLine = z.infer<typeof Order>;

interface Routes {
  "GET /orders/export": {
    responses: { 200: AsyncIterable<OrderLine> };
  };
}
// The 200 is NDJSON: read it one line at a time.
const manifest = {
  "GET /orders/export": { chunks: { 200: "ndjson" } },
} as const satisfies RouteManifest<Routes>;

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
  manifest,
  // Check each line, and stop at the first bad one.
  validate: { onFailure: { response: "throw" } },
  routes: {
    "GET /orders/export": {
      validate: { response: { 200: { custom: Order } } },
    },
  },
});

// Read two orders, then stop: the rest is never fetched.
const first = await api.get("/orders/export");
if (first.ok) {
  for await (const order of first.data) {
    console.log("order", order.id, order.loaf);
    if (order.id === 2) break;
  }
}
await Bun.sleep(50);

// Read them all: the fifth line fails its check.
const all = await api.get("/orders/export");
if (all.ok) {
  try {
    for await (const order of all.data) {
      console.log("order", order.id, order.loaf);
    }
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    console.log("stopped:", error.issues[0]?.message);
  }
}
await Bun.sleep(50);
