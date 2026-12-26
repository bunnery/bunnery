/**
 * A remote worker and what happens on the way to its executor: a platform's
 * own authorisation header, the job names it sends, an answer lost after
 * the job ran, executors behind a load balancer with and without a shared
 * store, an attempt cancelled when it times out, and its endpoint settings
 * changed while it runs.
 *
 * ```bash
 * bun 09-integrations/remote-worker-transport.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-transport.ts
 * ```
 *
 * - **`headers`** adds request headers, such as a platform's own key in
 *   front of the executor. Without it the platform answers `401`, which
 *   opens the breaker: the job waits in its claim and is not failed.
 * - **`names`** is the job names the executor runs: a job of another name
 *   fails with `HandlerNotFoundError` without a request.
 * - **A lost answer costs no attempt**: the worker asks the executor what
 *   became of the attempt (its attempt status) and settles it from the
 *   executor's record, so the handler ran once.
 * - **Behind a load balancer, the executors need a shared `store`**
 *   (`createRemoteExecutorStore()`, or a KV of your own): the question can
 *   reach another instance, which without the record runs the job again.
 * - **An aborted attempt is cancelled**: past the job's `timeout` the worker
 *   sends a signed `cancel`, and the handler's `ctx.signal` aborts.
 * - **Live tuning**: `endpointMaxInFlight`, `endpointBatch` and
 *   `endpointTimeout` change through a config override, applied in place. A
 *   worker that runs its jobs anywhere else drops them, keeps running, and
 *   says why in `control.lastError`.
 */
import process from "node:process";
import { BunRouter } from "@bunnery/common";
import { BunJobs, createDriver, createJobsApi } from "@bunnery/jobs";
import {
  createRemoteExecutor,
  createRemoteExecutorStore,
  REMOTE_CANARY_JOB,
} from "@bunnery/jobs/remote";
import type {
  RemoteContext,
  RemoteExecutorStore,
  RemoteJob,
} from "@bunnery/jobs/remote";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker on the way to its executor");

// A placeholder, at least 32 bytes; a real one comes from the environment.
const SECRET = "example-remote-secret-not-a-real-one-0001";
/** The platform's own key in front of the executor; a placeholder. */
const PLATFORM_KEY = "demo-platform-key-not-a-real-secret";

/** How many times each job ran on an executor, by job id. */
const runs = new Map<string, number>();
/** What the handlers saw of a cancel. */
const cancelled: string[] = [];
const handlers = {
  resize: (job: RemoteJob) => {
    runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
    return `resized ${(job.data as { n: number }).n}`;
  },
  slow: async (job: RemoteJob, ctx: RemoteContext) => {
    runs.set(job.id, (runs.get(job.id) ?? 0) + 1);
    await new Promise<void>((resolve) => {
      ctx.signal.addEventListener("abort", () => resolve(), { once: true });
      setTimeout(resolve, 5_000);
    });
    if (ctx.signal.aborted) cancelled.push(job.id);
    return "slow done";
  },
};
/** An executor instance, with `store` when given. */
const executorWith = (store?: RemoteExecutorStore) =>
  createRemoteExecutor({
    secret: SECRET,
    name: "media-executor",
    handlers,
    ...(store === undefined ? {} : { store }),
  });

/** The instances behind the "load balancer", and which one answers next. */
let instances = [executorWith()];
let next = 0;
/** Whether to drop the answer of the next invoke, after the executor ran it. */
let loseNext = false;
/** Each POST's `op`, in order. */
const ops: string[] = [];

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    // The platform in front of the executor checks its own key first.
    if (request.headers.get("x-platform-key") !== PLATFORM_KEY)
      return new Response("unauthorised", { status: 401 });
    let op = "";
    if (request.method === "POST") {
      const body = (await request
        .clone()
        .json()
        .catch(() => ({}))) as { op?: string; jobs?: { name?: string }[] };
      op = body.op ?? "";
      // A new worker's canary is an invoke of a test job of its own: kept
      // apart, so the counts below are the queue's jobs.
      if (body.jobs?.some((job) => job.name === REMOTE_CANARY_JOB))
        op = "canary";
      ops.push(op);
    }
    const instance = instances[next % instances.length];
    const answer = await instance(request);
    if (op === "invoke" && loseNext) {
      loseNext = false;
      // The job ran; the answer is lost on the way back, and the balancer
      // sends what comes next to the other instance.
      next += 1;
      return new Response("bad gateway", { status: 502 });
    }
    return answer;
  },
});
const url = `http://127.0.0.1:${server.port}/jobs`;
const endpoint = {
  url,
  secret: SECRET,
  headers: { "x-platform-key": PLATFORM_KEY },
  transportRetry: { attempts: 3, maxDelay: 50 },
};

const errors: string[] = [];
const namespace = exampleNamespace("remote-worker-transport");
const jobs = new BunJobs({
  namespace,
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error") errors.push(event.message);
  },
});
const fast = { pollInterval: 10, maxBlock: 20 } as const;

/** A job's stored record, once it reaches `state`. */
async function settled(queue: string, id: string, state: string) {
  const q = jobs.queue(queue);
  await waitFor(`job ${id} ${state}`, async () => {
    return (await q.getJob(id))?.state === state;
  });
  return (await q.getJob(id))!;
}

const workers: { close: () => Promise<void> }[] = [];
/** Starts a remote worker on `queue` with `options` beside the endpoint's. */
function start(
  queue: string,
  options: Partial<typeof endpoint> & { names?: string[] } = {},
) {
  const worker = jobs.remoteWorker(queue, { ...endpoint, ...options }, fast);
  workers.push(worker);
  void worker.run();
  return worker;
}

try {
  /* ---------------------------------------------------------------- */
  step("1. headers: the platform's own key");

  const bare = jobs.remoteWorker("media-bare", { url, secret: SECRET }, fast);
  workers.push(bare);
  void bare.run();
  const blocked = await jobs.queue("media-bare").add("resize", { n: 1 });
  await waitFor("the breaker's alert", () => errors.length > 0);
  show("alert", errors[0]);
  const held = (await jobs.queue("media-bare").getJob(blocked.id))!;
  checkEqual(
    "without the header: a 401 opens the breaker, the job waits",
    [held.state, held.failedReason],
    ["active", null],
  );
  // Its attempt waits in the breaker, which close() drains like a running
  // one (for lockDuration, 30 s by default): force ends it now.
  await bare.close({ force: true });
  const media = start("media");
  const through = await jobs.queue("media").add("resize", { n: 2 });
  checkEqual(
    'with headers: { "x-platform-key": … } it runs',
    (await settled("media", through.id, "completed")).returnValue,
    "resized 2",
  );

  /* ---------------------------------------------------------------- */
  step("2. names: a job of another name is never sent");

  start("media-named", { names: ["resize"] });
  const before = ops.filter((op) => op === "invoke").length;
  const crop = await jobs.queue("media-named").add("crop", { n: 3 });
  const unknown = await settled("media-named", crop.id, "dead");
  checkEqual(
    "HandlerNotFoundError, and no invoke sent",
    [unknown.failedReason?.name, ops.filter((op) => op === "invoke").length],
    ["HandlerNotFoundError", before],
  );

  /* ---------------------------------------------------------------- */
  step("3. an answer lost after the job ran: asked about, not run again");

  ops.length = 0;
  loseNext = true;
  const lost = await jobs.queue("media").add("resize", { n: 4 });
  const done = await settled("media", lost.id, "completed");
  show("the worker's requests", ops);
  checkEqual(
    "completed on its first attempt, the handler run once",
    [done.returnValue, done.attemptsMade, runs.get(lost.id)],
    ["resized 4", 1, 1],
  );
  check(
    "the worker asked the attempt's status before anything else",
    ops.indexOf("status") > ops.indexOf("invoke"),
    ops,
  );

  /* ---------------------------------------------------------------- */
  step(
    "4. two instances behind a balancer: separate stores, then a shared one",
  );

  for (const [label, shared, expected] of [
    ["separate stores: the second instance runs it again", false, 2],
    ["one shared store: answered from the record, run once", true, 1],
  ] as const) {
    const store = shared ? createRemoteExecutorStore() : undefined;
    instances = [executorWith(store), executorWith(store)];
    next = 0;
    loseNext = true;
    const job = await jobs.queue("media").add("resize", { n: 5 });
    await settled("media", job.id, "completed");
    checkEqual(label, runs.get(job.id), expected);
  }

  /* ---------------------------------------------------------------- */
  step("5. a job past its timeout: the attempt cancelled on the executor");

  instances = [executorWith()];
  next = 0;
  ops.length = 0;
  const slow = await jobs
    .queue("media")
    .add("slow", {}, { attempts: 1, timeout: 300 });
  const timedOut = await settled("media", slow.id, "dead");
  // The executor also stops at the invoke's own deadline, so on a busy
  // machine the handler can see its signal before the cancel arrives.
  await waitFor(
    "the cancel sent and the handler's signal aborted",
    () => ops.includes("cancel") && cancelled.includes(slow.id),
  );
  show("its reason", timedOut.failedReason?.message);
  checkEqual(
    "the worker sent a signed cancel, and the handler's signal aborted",
    [ops.includes("cancel"), cancelled.includes(slow.id)],
    [true, true],
  );

  /* ---------------------------------------------------------------- */
  step("6. live tuning: endpoint settings changed while it runs");

  const controller = jobs.workers.controller("media");
  await controller.setConfig(media.key, {
    endpointMaxInFlight: 2,
    endpointBatch: 4,
    endpointTimeout: 60_000,
  });
  await media.syncControl();
  show("its config", media.config);
  checkEqual(
    "applied in place: maxInFlight, batch and timeout",
    [
      media.config.effective.endpointMaxInFlight,
      media.config.effective.endpointBatch,
      media.config.effective.endpointTimeout,
    ],
    [2, 4, 60_000],
  );
  const plain = jobs.worker("plain", () => "done", fast);
  workers.push(plain);
  void plain.run();
  await jobs.workers.controller("plain").setConfig(plain.key, {
    endpointBatch: 4,
    concurrency: 3,
  });
  await plain.syncControl();
  show("a local worker's control", plain.control);
  checkEqual(
    "a worker of another kind drops the endpoint setting, keeps the rest",
    [
      plain.config.effective.endpointBatch,
      plain.config.effective.concurrency,
      plain.control.lastError?.message.startsWith(
        "endpointBatch applies only to a worker whose attempts run on a remote executor",
      ),
    ],
    [undefined, 3, true],
  );

  /* ---------------------------------------------------------------- */
  step("7. the management API: the executor's address only when asked");

  /** The `media` remote worker as `GET /workers` serves it. */
  const served = async (exposeEndpoints: boolean) => {
    const api = createJobsApi({
      jobs,
      basePath: "/admin/jobs",
      authorize: () => true,
      serialize: { exposeEndpoints },
    });
    const root = new BunRouter();
    root.use(api.basePath, api.router);
    const answer = (await (
      await root.fetch("/admin/jobs/workers?queue=media")
    ).json()) as {
      items: { id: string; target?: { endpoint?: string; remote?: object } }[];
    };
    return answer.items.find((item) => item.id === media.id)?.target;
  };
  const hidden = await served(false);
  const shown = await served(true);
  show("by default", hidden);
  checkEqual(
    "by default: the kind and what the executor said, no address",
    [hidden?.endpoint, hidden?.remote !== undefined],
    [undefined, true],
  );
  checkEqual(
    "with serialize.exposeEndpoints: its origin",
    shown?.endpoint,
    new URL(url).origin,
  );
} finally {
  for (const worker of workers) await worker.close();
  await jobs.purge();
  await jobs.close();
  await server.stop(true);
}

summary();
process.exit(process.exitCode ?? 0);
