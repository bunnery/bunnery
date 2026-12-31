import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    // Reports 30 and 80 percent, a fifth of a second apart.
    transcode: async (job) => {
      for (const percent of [30, 80]) {
        await Bun.sleep(200); // pretend to transcode
        await job.updateProgress(percent);
      }
      return "cat.mp4";
    },
  },
});

const server = serveHttp(executor, { port: 4000 });
console.log(`Executor on ${server.url}`);
