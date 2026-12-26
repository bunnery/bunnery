/**
 * A processor that pushes against its container's limits, one way per job
 * name: `hog` allocates memory until the container's limit stops it,
 * `chatty` writes more output than `maxLogBytes` keeps, `stubborn` ignores
 * the request to stop, and `polite` stops when asked.
 *
 * Run by `container-limits.ts` inside a container. Not meant to be run on its
 * own.
 */
import { defineProcessor } from "@bunnery/jobs";

/** What a pressure job carries. */
export interface PressureData {
  /** For `chatty`: how many lines to write. */
  lines?: number;
}

/** Waits `ms`, or until `signal` aborts when one is given. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export default defineProcessor<PressureData, string>(async (job, ctx) => {
  switch (job.name) {
    case "hog": {
      // Keep every block, touched, so the pages are really used.
      const kept: Uint8Array[] = [];
      for (;;) {
        kept.push(new Uint8Array(8 * 1024 * 1024).fill(1));
        await sleep(1);
      }
    }
    case "chatty": {
      for (let line = 1; line <= (job.data.lines ?? 100); line++) {
        console.log(`line ${line} of the processor's output`);
      }
      return "chatted";
    }
    case "stubborn": {
      // Ignores ctx.signal: only the kill ends it.
      await sleep(60_000);
      return "never";
    }
    case "polite": {
      // Says it has started, so a stop from outside can wait for it.
      await job.log("polite: started");
      await sleep(60_000, ctx.signal);
      ctx.signal.throwIfAborted();
      return "finished";
    }
    default:
      throw new Error(`no such pressure: ${job.name}`);
  }
});
