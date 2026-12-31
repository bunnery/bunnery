import { computeBackoff, retry, withTimeout } from "@bunnery/common";
import { z } from "zod";

// A stand-in price service: busy for its first two calls,
// and never answering /slow.
let calls = 0;
const service = Bun.serve({
  port: 0,
  fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/missing") {
      return new Response("No such item", { status: 404 });
    }
    if (pathname === "/slow") return new Promise(() => {});
    calls++;
    const busy = { status: 503 };
    if (calls <= 2) return new Response("Busy", busy);
    return Response.json({ item: "rye", price: 4.5 });
  },
});

// A failed answer, with its status, so retry can decide.
class HttpError extends Error {
  override readonly name = "HttpError";
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

const Price = z.object({
  item: z.string(),
  price: z.number(),
});

// Wait 200 ms, then 400, 800…, never more than 2 s,
// each give or take 10%.
const backoff = {
  type: "exponential",
  delay: 200,
  max: 2_000,
  jitter: true,
} as const;

function price(path: string, signal: AbortSignal) {
  const url = new URL(path, service.url);
  return retry(
    async () => {
      const answer = await fetch(url, { signal });
      if (!answer.ok) throw new HttpError(answer.status);
      return Price.parse(await answer.json());
    },
    {
      attempts: 4,
      backoff,
      signal,
      // Busy or down is worth another try; 404 is not.
      shouldRetry: (error) =>
        error instanceof HttpError &&
        (error.status === 429 || error.status >= 500),
      onRetry: (error, attempt) => {
        const why = String(error);
        console.log(`attempt ${attempt} failed: ${why}`);
      },
    },
  );
}

// Every call gets a time limit for all its attempts.
async function fetchPrice(path: string) {
  const stop = new AbortController();
  const work = price(path, stop.signal);
  const limit = { onTimeout: () => stop.abort() };
  try {
    const found = await withTimeout(work, 1_000, limit);
    console.log(`${found.item} costs ${found.price}`);
  } catch (error) {
    console.log(`${path} gave up: ${String(error)}`);
  }
}

await fetchPrice("/rye");
await fetchPrice("/missing");
await fetchPrice("/slow");

// The schedule without the jitter, attempt by attempt.
const plain = { ...backoff, jitter: false };
const tries = [1, 2, 3, 4, 5];
const waits = tries.map((n) => computeBackoff(n, plain));
console.log(`waits: ${waits.join(", ")} ms`);

await service.stop(true);
