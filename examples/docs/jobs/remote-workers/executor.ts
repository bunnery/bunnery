import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

// Both sides sign with this. At least 32 characters.
const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

// Runs on another machine. It never sees the queue's store.
const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job) => {
      const { file } = job.data as { file: string };
      await Bun.sleep(50); // pretend to resize the image
      return `${file} resized`;
    },
  },
});

const server = Bun.serve({ port: 4000, fetch: executor });
console.log(`Executor on ${server.url}`);
