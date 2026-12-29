import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

// A comma-separated list: it signs with the first, accepts any.
const secrets = (process.env.EXECUTOR_SECRETS ?? "").split(",");
const port = Number(process.env.PORT ?? 4000);

const executor = createRemoteExecutor({
  secret: secrets,
  handlers: {
    resize: async (job) => `${job.id} resized`,
  },
});

const server = serveHttp(executor, { port });
console.log(`Executor on ${server.url}, ${secrets.length} secret(s)`);
