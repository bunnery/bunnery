import type { ClientFetchInit, RouteManifest } from "@bunnery/client";
import { createClient } from "@bunnery/client";

interface Routes {
  "POST /payments": {
    body: { amount: number };
    responses: { 201: { payment: number } };
  };
}

// The route honours an Idempotency-Key header.
const manifest = {
  "POST /payments": {
    statuses: [201],
    idempotency: { header: "Idempotency-Key", required: false },
  },
} as const satisfies RouteManifest<Routes>;

// A network that loses the first answer, after the server
// has charged the card.
let lose = true;
async function flakyFetch(request: Request, init?: ClientFetchInit) {
  const key = request.headers.get("idempotency-key");
  console.log(`Sent with key: ${key === null ? "none" : "yes"}`);
  const response = await fetch(request, init);
  if (lose) {
    lose = false;
    throw new TypeError("the connection dropped");
  }
  return response;
}

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  fetch: flakyFetch,
  headers: { "x-account": "ada" },
  retry: { attempts: 2, baseMs: 100, jitter: 0 },
});

const answer = await api.post("/payments", {
  body: { amount: 2_500 },
  idempotencyKey: "order-1042", // the order's own id
});
if (answer.ok) {
  const replayed = answer.headers["idempotent-replayed"];
  console.log(`Payment ${answer.data.payment}, replayed: ${replayed}`);
}
