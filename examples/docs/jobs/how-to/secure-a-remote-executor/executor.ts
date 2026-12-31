import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job) => `${job.id} resized`,
  },
});

const server = serveHttp(executor, {
  port: 4000,
  tls: {
    cert: Bun.file("executor.crt"),
    key: Bun.file("executor.key"),
    // Only a caller with a certificate this CA signed gets in.
    ca: await Bun.file("ca.crt").text(),
  },
});
console.log(`Executor on ${server.url}`);
