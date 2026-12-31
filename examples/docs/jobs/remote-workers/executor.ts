import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";

// Both sides sign with this. At least 32 characters.
const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

// Runs on another machine. It never sees the queue's store.
const executor = createRemoteExecutor({
  secret,
  handlers: {
    // The data this handler expects, named by a generic.
    resize: async (job: RemoteJob<{ file: string }>) => {
      const { file } = job.data;
      await Bun.sleep(50); // pretend to resize the image
      return `${file} resized`;
    },
  },
});

const server = Bun.serve({ port: 4000, fetch: executor });
console.log(`Executor on ${server.url}`);
