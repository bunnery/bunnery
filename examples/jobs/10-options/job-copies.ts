/**
 * Every job you are handed is your own copy, on every driver; the
 * management API's `serialize` hooks are handed their own copy too; and a
 * queue's data checked with @bunnery/jobs' own `s` schema builder.
 *
 * ```bash
 * bun 10-options/job-copies.ts                     # memory
 * EXAMPLE_DRIVER=sqlite bun 10-options/job-copies.ts
 * ```
 *
 * - Changing a job's `data` (or any nested value) in place changes neither
 *   the stored job, nor what another reader sees, nor the data a retry
 *   starts from; `updateData()` is how the stored data changes.
 * - A `serialize.job` hook that changes the object in place for one request
 *   reaches neither the stored record nor the next request.
 * - `s` (from `@bunnery/jobs/lib/api`) is a Standard Schema: a queue given
 *   `{ schema: { data } }` refuses bad data at `add()`, before anything is
 *   written, and hands the worker the schema's output.
 */
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  BunJobs,
  BunQueue,
  BunQueueWorker,
  createJobsApi,
} from "@bunnery/jobs";
import { s } from "@bunnery/jobs/lib/api";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Your own copy of every job; s schemas");

interface Order {
  id: string;
  lines: { sku: string; qty: number }[];
  notes?: string[];
}

const namespace = exampleNamespace("examples-job-copies");
const jobs = new BunJobs({
  namespace,
  driver: exampleDriver(),
  logger: noopLogger,
});
const queue = jobs.queue<Order, void>("orders");

try {
  /* ---------------------------------------------------------------- */
  step("What add() and a read return are yours to change");

  const added = await queue.add("pack", {
    id: "o-1",
    lines: [{ sku: "mug", qty: 1 }],
  });
  added.data.lines[0]!.qty = 99;
  added.data.lines.push({ sku: "spoon", qty: 5 });
  const read = await queue.getJob(added.id);
  checkEqual("the stored job kept its lines", read?.data.lines, [
    { sku: "mug", qty: 1 },
  ]);
  read!.data.id = "changed";
  checkEqual(
    "another reader sees the stored data",
    (await queue.getJob(added.id))?.data.id,
    "o-1",
  );

  await added.updateData({ ...added.data, notes: ["fragile"] });
  checkEqual(
    "updateData() is how the stored data changes",
    (await queue.getJob(added.id))?.data.notes,
    ["fragile"],
  );

  /* ---------------------------------------------------------------- */
  step("A retry starts from the stored data, whatever the handler changed");

  const seen: number[] = [];
  const shipments = jobs.queue<Order, void>("shipments");
  const worker = new BunQueueWorker<Order, void>(
    "shipments",
    async (job) => {
      seen.push(job.data.lines[0]!.qty);
      job.data.lines[0]!.qty += 1000; // in place, then fail
      if (seen.length === 1) throw new Error("the courier was down");
    },
    { namespace, driver: jobs.driver, pollInterval: 20, logger: noopLogger },
  );
  void worker.run();
  await shipments.add(
    "ship",
    { id: "o-2", lines: [{ sku: "plate", qty: 2 }] },
    { attempts: 2, backoff: { type: "fixed", delay: 10 } },
  );
  await waitFor("two attempts", () => seen.length === 2);
  show("qty each attempt saw", seen);
  checkEqual("the retry started from the stored qty, not 1002", seen, [2, 2]);
  await worker.close();

  /* ---------------------------------------------------------------- */
  step("serialize.job is handed its own copy, per request");

  const tagged = await queue.add("audit", { id: "o-3", lines: [], notes: [] });
  let calls = 0;
  const api = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    authorize: () => true,
    logger: noopLogger,
    serialize: {
      job: (dto) => {
        calls += 1;
        // In place, for this request alone.
        const data = dto.data;
        if (typeof data === "object" && data !== null && !Array.isArray(data)) {
          const notes = data.notes;
          if (Array.isArray(notes)) notes.push(`seen by request ${calls}`);
        }
        return dto;
      },
    },
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  app.use(api.basePath, api.router);
  const get = async () =>
    (await (
      await app.fetch(`/jobs-api/queues/orders/jobs/${tagged.id}?include=data`)
    ).json()) as { data: Order };
  checkEqual("the first request", (await get()).data.notes, [
    "seen by request 1",
  ]);
  checkEqual(
    "the second does not carry the first's change",
    (await get()).data.notes,
    ["seen by request 2"],
  );
  checkEqual(
    "nor does the stored job",
    (await queue.getJob(tagged.id))?.data.notes,
    [],
  );

  /* ---------------------------------------------------------------- */
  step("s: @bunnery/jobs' own schema builder on a queue");

  const Email = s.object({
    to: s.string({ pattern: "^[^@\\s]+@[^@\\s]+$" }),
    retries: s.integer({ minimum: 0, default: 3 }),
  });
  const mail = new BunQueue("mail", {
    namespace,
    driver: jobs.driver,
    schema: { data: Email },
  });
  await checkRejects(
    "a bad address is refused at add(), before anything is written",
    () => mail.add("send", { to: "not an address", retries: 1 }),
  );
  checkEqual("so nothing was stored", await mail.count("waiting"), 0);
  const received: unknown[] = [];
  const mailer = new BunQueueWorker(
    "mail",
    async (job) => {
      received.push(job.data);
    },
    {
      namespace,
      driver: jobs.driver,
      pollInterval: 20,
      schema: { data: Email },
      logger: noopLogger,
    },
  );
  void mailer.run();
  await mail.add("send", { to: "ada@example.com" } as never);
  await waitFor("the mail job", () => received.length === 1);
  checkEqual(
    "the worker gets the schema's output: retries filled in",
    received[0],
    { to: "ada@example.com", retries: 3 },
  );
  await mailer.close();
  await mail.close();
} finally {
  await jobs.driver.purge?.(namespace);
  await jobs.close();
}

summary();
