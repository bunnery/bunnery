/**
 * The media jobs, as plain `{ name, handler }` definitions: one module that
 * the producer imports for the names (and defines them with their options),
 * and that the processor file `media.ts` hands to `defineProcessors`.
 *
 * Each handler reports where it ran, so `processor-file.ts` can check that a
 * `"worker-thread"` or `"child-process"` target ran it there and not in the
 * worker's own thread. Not meant to be run on its own.
 */
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { defineProcessor } from "@bunnery/jobs";

/** Where an attempt ran, as each handler reports it. */
export interface RanIn {
  /** The process id the handler ran in. */
  pid: number;
  /** Whether it ran on a process's main thread (false inside a `Worker`). */
  mainThread: boolean;
  /**
   * `BUN_JOBS_MODE`, the target that started the attempt, in the target's
   * own word (`"worker-thread"` or `"child-process"`).
   */
  mode: string | null;
}

/** What a resize job carries. */
export interface Resize {
  /** The image to resize. */
  imageId: number;
  /** The width to resize it to, in pixels. */
  width: number;
}

/** What a transcode job carries. */
export interface Transcode {
  /** The video to transcode. */
  videoId: number;
  /** The codec to transcode it to. */
  codec: "av1" | "h264";
}

/** What a notify job carries. */
export interface Notify {
  /** Who to tell. */
  to: string;
}

/** Where this attempt is running. */
function ranIn(): RanIn {
  return {
    pid: process.pid,
    mainThread: isMainThread,
    mode: process.env.BUN_JOBS_MODE ?? null,
  };
}

/** Resizes an image (here: says what it would have written). */
export const resize = {
  name: "resize",
  handler: defineProcessor<Resize, RanIn & { file: string }>(async (job) => {
    await job.updateProgress(50);
    return {
      ...ranIn(),
      file: `images/${job.data.imageId}-${job.data.width}w.webp`,
    };
  }),
};

/** Transcodes a video, logging each pass to the job's log. */
export const transcode = {
  name: "transcode",
  handler: defineProcessor<Transcode, RanIn & { passes: number }>(
    async (job, ctx) => {
      for (const pass of [1, 2]) {
        ctx.signal.throwIfAborted();
        await ctx.log(`pass ${pass} of video ${job.data.videoId}`);
      }
      return { ...ranIn(), passes: 2 };
    },
  ),
};

/** Tells someone their media is ready. */
export const notify = {
  name: "notify",
  handler: defineProcessor<Notify, RanIn & { sent: string }>((job) => ({
    ...ranIn(),
    sent: `ready: ${job.data.to}`,
  })),
};
