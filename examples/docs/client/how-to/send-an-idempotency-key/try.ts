import type { ClientMiddleware } from "@bunnery/client";
import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

// Loses the server's first answer, as a proxy that
// times out would: the card was charged, but the page
// is told 503, and retries.
const loseFirstAnswer: ClientMiddleware = async (ctx, next) => {
  const response = await next();
  if (ctx.attempt > 1) return response;
  return new Response(null, { status: 503 });
};

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  headers: { "x-user": "ada" },
  middleware: [loseFirstAnswer],
  retry: { jitter: 0 },
});

const paid = await api.post("/payments", {
  body: { amount: 25 },
});
if (paid.ok) {
  const replayed = paid.headers["idempotent-replayed"];
  console.log("Paid:", paid.data.id, paid.data.amount);
  console.log("Replayed:", replayed);
}
