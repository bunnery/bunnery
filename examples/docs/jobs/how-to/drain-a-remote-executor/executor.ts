import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    report: async (job) => {
      await job.updateProgress(0); // started
      await Bun.sleep(4_000); // a long job
      return `${job.id} built`;
    },
  },
});

// Answers /healthz and /readyz too, for the platform's probes.
const server = serveHttp(executor, { port: 4000 });
await Bun.write("executor.pid", String(process.pid));
console.log(`Executor on ${server.url}`);

async function shutDown() {
  console.log("Draining");
  await executor.drain({ graceMs: 20_000 });
  await server.stop();
  console.log("Stopped");
}

// What the platform sends before it replaces this server.
process.on("SIGTERM", () => void shutDown());
