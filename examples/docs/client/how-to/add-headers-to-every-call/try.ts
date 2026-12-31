import { makeClient, timings } from "./client";
import { app } from "./server";

const api = makeClient((request) => app.fetch(request));

const order = await api.get("/orders/:id", {
  params: { id: "ord_1" },
});
if (order.ok) {
  const fresh = /^[0-9a-f]{32}$/.test(order.data.trace);
  console.log("new trace id:", fresh);
}

// A trace the caller already has is kept, not replaced.
const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const traceparent = `00-${traceId}-00f067aa0ba902b7-01`;
const child = await api.get("/orders/:id", {
  params: { id: "ord_2" },
  headers: { traceparent },
});
if (child.ok) console.log("kept:", child.data.trace === traceId);
console.log("timed attempts:", timings.length);
