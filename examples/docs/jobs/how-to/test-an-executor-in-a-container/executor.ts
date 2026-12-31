import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const executor = createRemoteExecutor({
  secret: process.env.EXECUTOR_SECRET ?? "",
  handlers: {
    // The kit's echo handler: answers its data unchanged.
    echo: (job) => job.data,
  },
});

const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 4000),
  path: "/jobs",
});
// The line spawnExecutor() waits for.
console.log(JSON.stringify({ listening: `${server.url}` }));

process.on("SIGTERM", () => {
  console.error("draining");
  void executor.drain({ graceMs: 5_000 }).then(async () => {
    await server.stop();
    process.exit(0);
  });
});
