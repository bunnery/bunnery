import { BunJobs } from "@bunnery/jobs";

// An API's refusal, with how long it asked us to wait.
class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
  ) {
    super(`The API answered ${status}`);
  }
}

// Retry-After is seconds ("2") or a date (HTTP's format).
function retryAfterMs(response: Response): number | null {
  const value = response.headers.get("retry-after");
  if (value === null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

const jobs = new BunJobs({ namespace: "my-app" });

jobs.defineBackoff("retryAfter", ({ attempt, error, options }) => {
  // Our own wait: 200 ms, then 400, 800 and so on.
  const fallback = (options.delay ?? 200) * 2 ** (attempt - 1);
  let wait: number | false = fallback;
  if (error instanceof ApiError) {
    const later = error.status === 429 || error.status >= 500;
    // Wait as long as asked; a bad key or request never heals.
    wait = later ? (error.retryAfterMs ?? fallback) : false;
  }
  const next = wait === false ? "giving up" : `next try in ${wait} ms`;
  console.log(`Attempt ${attempt}: ${error.message}, ${next}`);
  return wait;
});

// A stand-in for the real API: what each call answers.
const answers: Record<string, Response[]> = {
  orders: [
    new Response(null, { status: 429, headers: { "retry-after": "1" } }),
    new Response(null, { status: 503 }),
    new Response("ok"),
  ],
  "bad-key": [new Response(null, { status: 401 })],
};

interface Sync {
  feed: string;
}

jobs.define<Sync>("sync", async (job) => {
  const response = answers[job.data.feed]?.shift() ?? new Response("ok");
  if (!response.ok) {
    throw new ApiError(response.status, retryAfterMs(response));
  }
  console.log(`${job.data.feed}: synced`);
});

const worker = await jobs.start();
// Resolves once the job with this id has completed or died.
function settled(id: string) {
  return new Promise<void>((resolve) => {
    const end = (job: { id: string }) => {
      if (job.id === id) resolve();
    };
    worker.on("completed", end);
    worker.on("dead", end);
  });
}
worker.on("dead", (job) => {
  const { feed } = job.data as Sync;
  console.log(`${feed}: dead after ${job.attemptsMade} try`);
});

const retry = {
  attempts: 5,
  backoff: { type: "retryAfter", delay: 200, max: 60_000 },
};
for (const feed of ["orders", "bad-key"]) {
  const job = await jobs.now("sync", { feed }, retry);
  await settled(job.id);
}
await jobs.close();
