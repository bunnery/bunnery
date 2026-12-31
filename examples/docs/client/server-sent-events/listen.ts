import { createClient, HttpError } from "@bunnery/client";
import { sse } from "@bunnery/client/sse";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const token = "demo-token-not-a-real-secret";
const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  headers: { authorization: `Bearer ${token}` },
});

const events = sse(api, "GET /orders/:id/events", {
  params: { id: "42" },
});
for await (const event of events) {
  if (event.event === "status") {
    console.log(event.id, event.data.step);
  }
  if (event.event === "delivered") {
    console.log(event.id, "delivered");
    break;
  }
}

// Without the header, the server answers 401: the
// stream ends at once with the route's typed error.
const signedOut = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});
try {
  const stream = sse(signedOut, "GET /orders/:id/events", {
    params: { id: "42" },
  });
  for await (const event of stream) console.log(event.event);
} catch (error) {
  if (error instanceof HttpError) {
    console.log(error.status, error.error);
  }
}
