/**
 * A remote executor going away, and a claim that arrives too late: a
 * `503 DRAINING` waited out inside the claim, and an older claim of a job
 * turned away `STALE_FENCE` once a newer one has reached the executor.
 *
 * ```bash
 * bun 09-integrations/remote-worker-draining.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-draining.ts
 * ```
 *
 * - **A draining executor is waited for inside the claim.** An executor
 *   being replaced (a rolling deploy) answers `503` with the problem
 *   `DRAINING`; the worker tries again after its `retry-after` (else a short
 *   backoff), at most `transportRetry.maxDelay`, without using a
 *   `transportRetry` try or counting toward the breaker, and the job
 *   completes on its first attempt.
 * - **Fencing.** Every claim of a job carries a fence, newer for each claim,
 *   and the executor keeps the newest it has seen per job. A request still
 *   carrying an older claim (held up on the way while the job timed out and
 *   was claimed again) is turned away `STALE_FENCE`, and its handler never
 *   runs, so a late duplicate cannot run the job a second time.
 */
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A draining executor, and a claim that arrives too late");

// A placeholder, at least 32 bytes; a real one comes from the environment.
const SECRET = "example-remote-secret-not-a-real-one-0005";

/** The fences each job's handler ran under, by job id. */
const ranWith = new Map<string, string[]>();
const executor = createRemoteExecutor({
  secret: SECRET,
  name: "publish-executor",
  handlers: {
    publish: (job: RemoteJob) => {
      ranWith.set(job.id, [...(ranWith.get(job.id) ?? []), job.fence]);
      return "published";
    },
  },
});

/** What the front of the executor does with the next invokes. */
const plan = {
  /** How many invokes to answer `503 DRAINING`, and with which `retry-after`. */
  draining: [] as (string | null)[],
  /** Whether to hold the next invoke back instead of passing it on. */
  holdNext: false,
};
/** An invoke held back on the way: its headers and body, to deliver later. */
let held: { headers: Headers; body: string } | undefined;
/** When each invoke arrived, ms. */
const invokesAt: number[] = [];

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    if (request.method !== "POST") return await executor(request);
    const body = await request.text();
    const op = (JSON.parse(body) as { op?: string }).op;
    if (op === "invoke") {
      invokesAt.push(performance.now());
      if (plan.draining.length > 0) {
        const after = plan.draining.shift();
        return Response.json(
          {
            type: "urn:bun-jobs:error:DRAINING",
            title: "draining",
            status: 503,
            code: "DRAINING",
          },
          {
            status: 503,
            headers: {
              "content-type": "application/problem+json",
              ...(after === null ? {} : { "retry-after": after }),
            },
          },
        );
      }
      if (plan.holdNext) {
        // Held up on the way; the worker hears nothing back.
        plan.holdNext = false;
        held = { headers: new Headers(request.headers), body };
        return await new Promise<Response>(() => {});
      }
    }
    return await executor(
      new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body,
      }),
    );
  },
});

const errors: string[] = [];
const namespace = exampleNamespace("remote-worker-draining");
const jobs = new BunJobs({
  namespace,
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error") errors.push(event.message);
  },
});
const worker = jobs.remoteWorker(
  "publish",
  {
    url: `http://127.0.0.1:${server.port}/jobs`,
    secret: SECRET,
    // One answer per invoke, so the late request's answer below is one JSON
    // body (a streaming worker's would be a stream of frames).
    binding: "http",
    // retry-after is honoured up to maxDelay, the longest pause between tries.
    transportRetry: { attempts: 2, maxDelay: 1500 },
  },
  { pollInterval: 10, maxBlock: 20 },
);
void worker.run();
const queue = jobs.queue("publish");

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

try {
  /* ---------------------------------------------------------------- */
  step("1. 503 DRAINING: waited out inside the claim");

  // Four answers with no retry-after (more than transportRetry's two
  // tries), then one asking for a second.
  plan.draining = [null, null, null, null, "1"];
  invokesAt.length = 0;
  const started = performance.now();
  const job = await queue.add("publish", { post: 1 });
  const done = await settled(job.id, "completed");
  const waited = invokesAt.at(-1)! - invokesAt.at(-2)!;
  show("invokes sent", invokesAt.length);
  show("waited before the last, ms", Math.round(waited));
  checkEqual(
    "completed on its first attempt, the handler run once",
    [done.returnValue, done.attemptsMade, ranWith.get(job.id)?.length],
    ["published", 1, 1],
  );
  checkEqual(
    "five DRAINING answers and the one that ran: no transport try used up",
    invokesAt.length,
    6,
  );
  check(
    "retry-after: 1 was honoured (under maxDelay's 1500)",
    waited >= 900 && waited < 1500,
    waited,
  );
  checkEqual("and no breaker alert", errors, []);
  show("took, ms", Math.round(performance.now() - started));

  /* ---------------------------------------------------------------- */
  step("2. STALE_FENCE: an older claim arriving after a newer one");

  plan.holdNext = true;
  const late = await queue.add(
    "publish",
    { post: 2 },
    { attempts: 2, backoff: 0, timeout: 300 },
  );
  // Attempt 1's invoke is held up; the job times out, and attempt 2 (a new
  // claim, a newer fence) reaches the executor and runs.
  const second = await settled(late.id, "completed");
  checkEqual(
    "completed on its second claim",
    [second.attemptsMade, ranWith.get(late.id)?.length],
    [2, 1],
  );
  // Now the held request, still carrying attempt 1's claim, arrives.
  const answer = await executor(
    new Request(`http://127.0.0.1:${server.port}/jobs`, {
      method: "POST",
      headers: held!.headers,
      body: held!.body,
    }),
  );
  const { outcomes } = (await answer.json()) as {
    outcomes: { op: string; code?: string }[];
  };
  // Its fence names the claiming process, so only the verdict is shown.
  const verdict = outcomes.map(({ op, code }) => ({ op, code }));
  show("the executor's answer to the late request", verdict);
  checkEqual("turned away STALE_FENCE", verdict, [
    { op: "rejected", code: "STALE_FENCE" },
  ]);
  checkEqual(
    "and its handler never ran: one run, under the newer fence",
    ranWith.get(late.id)?.length,
    1,
  );
} finally {
  await worker.close({ force: true });
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
