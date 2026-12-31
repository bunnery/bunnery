import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    transcode: async (job) => {
      await job.log("first pass");
      for (const percent of [25, 50, 75]) {
        await Bun.sleep(200); // pretend to transcode
        await job.updateProgress(percent);
      }
      return "cat.mp4";
    },
  },
});

// Keeps a long job's quiet connection open, unlike a
// plain Bun.serve, whose idle timer would cut it.
const server = serveHttp(executor, { port: 4000 });
console.log(`Executor on ${server.url}`);
