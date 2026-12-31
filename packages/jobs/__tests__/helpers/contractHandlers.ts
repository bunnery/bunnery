/**
 * The executors' handler contract, in TypeScript: `echo`, `progress`,
 * `fail`, `fatal` and `slow`, as every reference executor runs them, so the
 * conformance kit's handlers tier can drive the TypeScript executor in
 * process or as a process (`fixtures/processes/contract-executor.ts`).
 * `onStart` hears each job start, for the `{"ran"}` lines.
 */
import type { RemoteJobHandler } from "../../lib/remote/index";
import { UnrecoverableJobError } from "../../lib/shared/errors";

/** The handler names the kit's `handlers` option takes, as the references name them. */
export const CONTRACT_NAMES = {
  progress: "progress",
  fail: "fail",
  fatal: "fatal",
  slow: "slow",
} as const;

/** The contract's handlers; `onStart(name, job)` is called as each starts. */
export function contractHandlers(
  onStart: (
    name: string,
    job: { id: string; attemptsMade: number },
  ) => void = () => {},
): Record<string, RemoteJobHandler> {
  const started =
    (name: string, run: RemoteJobHandler): RemoteJobHandler =>
    async (job, ctx) => {
      onStart(name, job);
      return await run(job, ctx);
    };
  return {
    echo: started("echo", (job) => job.data),
    progress: started("progress", async (job) => {
      await job.updateProgress(50);
      await job.log("half way");
      return { done: true };
    }),
    fail: started("fail", (job) => {
      throw new Error(
        (job.data as { message?: string } | null)?.message ?? "failed",
      );
    }),
    fatal: started("fatal", () => {
      throw new UnrecoverableJobError("fatal");
    }),
    slow: started("slow", async (job, ctx) => {
      const { ms = 1_000, everyMs } = (job.data ?? {}) as {
        ms?: number;
        everyMs?: number;
      };
      const begun = Date.now();
      let reported = 0;
      while (Date.now() - begun < ms && !ctx.signal.aborted) {
        const step = Math.min(everyMs ?? ms, ms - (Date.now() - begun), 50);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.max(step, 1));
          ctx.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        if (
          everyMs !== undefined &&
          Date.now() - begun >= (reported + 1) * everyMs
        ) {
          reported += 1;
          await job.updateProgress(
            Math.min(99, Math.round(((Date.now() - begun) / ms) * 100)),
          );
        }
      }
      if (ctx.signal.aborted) {
        throw new Error("cancelled");
      }
      return { slept: ms };
    }),
  };
}
