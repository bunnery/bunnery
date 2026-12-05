import { BunQueueWorker } from "@kingsleyweb/bun-jobs";

export const worker = new BunQueueWorker<{ ids: number[] }>(
  "exports",
  async (job, ctx) => {
    for (const id of job.data.ids) {
      ctx.signal.throwIfAborted(); // stop between steps
      await Bun.sleep(10); // pretend to export one row
      console.log(`exported ${id}`);
    }
  },
  { namespace: "my-app", driver: { type: "memory" } },
);
