import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const name = process.env.EXECUTOR_NAME ?? "media-executor";
const local = "ws://127.0.0.1:3000/bun-jobs";
const url = process.env.WORKER_URL ?? local;

// The data each resize job carries.
type Photo = RemoteJob<{ file: string }>;

const executor = createRemoteExecutor({
  secret,
  name,
  handlers: {
    resize: (job: Photo) => `${job.data.file} resized`,
  },
});

// Dials the worker, and again whenever the line drops.
const dialer = dialWebSocket(executor, { url });
console.log(`Dialling ${url} as ${name}`);

process.on("SIGTERM", () => void dialer.stop());
