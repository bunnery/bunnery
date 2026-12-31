import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

// One fetch handler serves requests and SSE sessions.
// The data each resize job carries.
type Photo = RemoteJob<{ file: string }>;

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job: Photo) => {
      await job.updateProgress(50);
      return `${job.data.file} resized`;
    },
  },
});

const server = Bun.serve({ port: 4000, fetch: executor });
console.log(`Executor on ${server.url}`);
