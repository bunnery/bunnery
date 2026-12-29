import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { serveTcp } from "@bunnery/jobs/remote/serve";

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

// One TCP connection per session; no HTTP on the way.
const server = serveTcp(executor, {
  hostname: "127.0.0.1",
  port: 4000,
});
console.log(`Executor on ${server.url}`);

process.on("SIGTERM", () => void server.stop());
