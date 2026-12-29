import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { serveUdp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

// The data each resize job carries.
type Photo = RemoteJob<{ file: string }>;

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: (job: Photo) => `${job.data.file} resized`,
  },
});

// One UDP socket for every session; /healthz over HTTP.
const server = await serveUdp(executor, {
  hostname: "127.0.0.1",
  port: 4000,
  healthPort: 0,
});
console.log(`Executor on udp://127.0.0.1:${server.port}`);

process.on("SIGTERM", () => void server.stop());
