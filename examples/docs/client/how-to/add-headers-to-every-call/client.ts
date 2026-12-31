import type { ClientMiddleware } from "@bunnery/client";
import { createClient } from "@bunnery/client";

export interface Routes {
  "GET /orders/:id": {
    params: { id: string };
    responses: { 200: { id: string; trace: string } };
  };
}

// 32 and 16 hex digits, as a W3C traceparent wants them.
const hex = (bytes: number) =>
  crypto.getRandomValues(new Uint8Array(bytes)).toHex();

// Starts a trace on each attempt, unless one is set.
const tracing: ClientMiddleware = async (ctx, next) => {
  const { headers } = ctx.request;
  if (!headers.has("traceparent")) {
    headers.set("traceparent", `00-${hex(16)}-${hex(8)}-01`);
  }
  return next();
};

// How long each attempt took, for your metrics.
export const timings: number[] = [];
const timing: ClientMiddleware = async (ctx, next) => {
  const started = performance.now();
  const response = await next();
  timings.push(performance.now() - started);
  const where = `${ctx.key} attempt ${ctx.attempt}`;
  console.log(`${where}: ${response.status}`);
  return response;
};

type Fetch = (request: Request) => Promise<Response>;
export function makeClient(fetch: Fetch) {
  return createClient<Routes>({
    baseUrl: "http://localhost",
    fetch,
    // Sent on every call; a function runs per request.
    headers: { "x-app": "bakery-web/1.4.0" },
    // Outermost first: timing measures what tracing sends.
    middleware: [timing, tracing],
  });
}
