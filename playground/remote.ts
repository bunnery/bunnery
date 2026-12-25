import type { BunJobs, RemoteWorker } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

/**
 * The queue whose jobs run on a **remote executor**: a `RemoteWorker` claims
 * each `transcodes` job, renews its lease for the whole call, and sends the
 * attempt to a `createRemoteExecutor()` over signed HTTP. The executor runs
 * the handler for the job's name and answers with the outcome, its log lines
 * and its progress, which the worker writes.
 *
 * | Queue        | Worker (stable key)      | Target     | What it shows |
 * |--------------|--------------------------|------------|---------------|
 * | `transcodes` | `api.transcodes.remote`  | `endpoint` | the executor's handlers running the jobs; one name it has no handler for, dead at its first attempt |
 *
 * Here the executor is a `Bun.serve` on a loopback port of this process, so
 * the playground needs nothing else. In a deployment it is a serverless
 * function or a container service with no access to the store.
 *
 * Look for it in the UI: the Workers page badges `api.transcodes.remote`
 * "Remote executor", and its page's Target card says it runs "Remote
 * handlers".
 */

/** The remote queue, its worker, and how to feed and stop them. */
export interface RemoteWorld {
  /** The worker, so the caller can close it with the rest. */
  workers: RemoteWorker[];
  /** Adds one transcode job, for the producer to call now and then. */
  addTranscode: () => Promise<unknown>;
  /** Stops the executor's server, after the worker has closed. */
  close: () => Promise<void>;
}

/** The key both ends sign with: a demo value, never a real secret. */
const SECRET = "playground-executor-key-not-a-real-secret";

const CLIPS = ["intro.mov", "keynote.mp4", "product-tour.webm"];

/** A random element. */
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** Starts the executor and the remote worker, and seeds the queue. */
export async function startRemote(jobs: BunJobs): Promise<RemoteWorld> {
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: "playground-transcoder",
    handlers: {
      transcode: async (job, ctx) => {
        const { clip } = job.data as { clip: string };
        for (const step of [25, 50, 75, 100]) {
          await Bun.sleep(300);
          if (ctx.signal.aborted) {
            throw ctx.signal.reason as Error;
          }
          await job.updateProgress(step);
        }
        await job.log(`transcoded ${clip} to 720p`);
        return { clip, height: 720 };
      },
    },
  });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: executor });

  const worker = jobs.remoteWorker(
    "transcodes",
    { url: `http://127.0.0.1:${server.port}/jobs`, secret: SECRET },
    { name: "remote", concurrency: 2 },
  );
  const transcodes = jobs.queue("transcodes");

  /** Adds one transcode job. */
  const addTranscode = async () =>
    await transcodes.add("transcode", { clip: pick(CLIPS) }, { attempts: 2 });

  for (let i = 0; i < 3; i++) {
    await addTranscode();
  }
  // A name the executor has no handler for: dead at its first attempt with
  // `HandlerNotFoundError`, although it has three.
  await transcodes.add(
    "subtitle",
    { clip: "keynote.mp4" },
    { jobId: "subtitle-keynote", attempts: 3 },
  );
  void worker.run();

  return {
    workers: [worker],
    addTranscode,
    close: async () => {
      await server.stop(true);
    },
  };
}
