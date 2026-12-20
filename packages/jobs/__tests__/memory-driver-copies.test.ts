import type { JobsDriver } from "../lib/index";
import { BunRouter, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { createJobsApi } from "../lib/api/createJobsApi";
import { FileDriver } from "../lib/drivers/file-driver";
import { BunJobs, BunQueue, BunQueueWorker, MemoryDriver } from "../lib/index";
import { makeTmpDir, testNamespace, waitFor } from "./helpers";

/**
 * The memory driver hands out jobs the way the drivers that store them as
 * text do: each read is the caller's own object, nested values included. So
 * the producer that edits what `add()` returned, a processor that edits
 * `job.data` during an attempt, and an API reader all leave the stored job,
 * and every other reader of it, as it was. The file driver runs the same
 * cases as the reference behaviour.
 */

/** Undone after each test, last first. */
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** The tenant payload every case starts from. */
interface Payload {
  tenant: string;
  items: number[];
  token?: string;
  n?: number;
}

const drivers: [string, () => Promise<JobsDriver>][] = [
  ["memory", async () => new MemoryDriver()],
  [
    "file",
    async () => {
      const dir = await makeTmpDir("memory-copies");
      cleanups.push(dir.cleanup);
      return new FileDriver({ root: dir.path });
    },
  ],
];

for (const [name, makeDriver] of drivers) {
  describe(`${name} driver: jobs handed out are the caller's own`, () => {
    /** A queue on a fresh driver, closed after the test. */
    async function queueOn(driver: JobsDriver) {
      const namespace = testNamespace("copies");
      const queue = new BunQueue<Payload>("work", {
        namespace,
        driver,
        logger: noopLogger,
      });
      cleanups.push(() => queue.close());
      return { namespace, queue };
    }

    it("keeps the stored job when the producer edits what add() returned", async () => {
      const driver = await makeDriver();
      const { queue } = await queueOn(driver);

      const added = await queue.add("a", { tenant: "A", items: [1] });
      added.data.tenant = "B";
      added.data.items.push(999);

      expect((await queue.getJob(added.id))?.data).toEqual({
        tenant: "A",
        items: [1],
      });
    });

    it("keeps the stored job, and so the retry, when an attempt edits job.data", async () => {
      const driver = await makeDriver();
      const { namespace, queue } = await queueOn(driver);
      const added = await queue.add(
        "b",
        { tenant: "A", items: [1], n: 0 },
        { attempts: 2 },
      );

      const seen: Payload[] = [];
      const readDuringAttempt: unknown[] = [];
      const worker = new BunQueueWorker<Payload>(
        "work",
        async (job) => {
          seen.push(structuredClone(job.data));
          job.data.n = (job.data.n ?? 0) + 1;
          job.data.token = "attempt-scratch";
          job.data.items.push(seen.length);
          readDuringAttempt.push((await queue.getJob(job.id))?.data);
          if (seen.length === 1) {
            throw new Error("first attempt fails");
          }
          return null;
        },
        {
          namespace,
          driver,
          logger: noopLogger,
          concurrency: 1,
          pollInterval: 10,
          maxBlock: 20,
        },
      );
      cleanups.push(() => worker.close());
      void worker.run();
      await waitFor(
        async () => (await queue.getJob(added.id))?.state === "completed",
      );

      const original = { tenant: "A", items: [1], n: 0 };
      // Each attempt starts from the data the job was added with.
      expect(seen).toEqual([original, original]);
      // A reader during the attempt sees the stored job, not the attempt's edits.
      expect(readDuringAttempt).toEqual([original, original]);
      expect((await queue.getJob(added.id))?.data).toEqual(original);
    });

    it("keeps the stored job when an API reader's serialize.job hook edits its copy", async () => {
      const driver = await makeDriver();
      const jobs = new BunJobs({
        namespace: testNamespace("copies-api"),
        driver,
        logger: noopLogger,
      });
      cleanups.push(() => jobs.close());
      const queue = jobs.queue<{ email: string; ssn: string }>("work");
      const job = await queue.add("signup", {
        email: "ada@example.com",
        ssn: "123-45-6789",
      });
      const api = createJobsApi({
        jobs,
        basePath: "/admin/jobs",
        logger: noopLogger,
        authorize: () => true,
        serialize: {
          job: (dto, _record, req) => {
            if (req.getHeader("x-role") !== "admin" && dto.data) {
              (dto.data as { ssn: string }).ssn = "***";
            }
            return dto;
          },
        },
      });
      cleanups.push(() => api.close());
      const root = new BunRouter();
      root.use(api.basePath, api.router);
      const read = async (role: string) => {
        const res = await root.fetch(
          new Request(`http://x/admin/jobs/queues/work/jobs/${job.id}`, {
            headers: { "x-role": role },
          }),
        );
        expect(res.status).toBe(200);
        return ((await res.json()) as { data: unknown }).data;
      };

      expect(await read("reader")).toEqual({
        email: "ada@example.com",
        ssn: "***",
      });
      expect(await read("admin")).toEqual({
        email: "ada@example.com",
        ssn: "123-45-6789",
      });
      expect((await queue.getJob(job.id))?.data).toEqual({
        email: "ada@example.com",
        ssn: "123-45-6789",
      });
    });
  });
}
