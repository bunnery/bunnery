import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { dialTcp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const local = "tcp://127.0.0.1:3000";
const url = process.env.WORKER_URL ?? local;

// The data each resize job carries.
type Photo = RemoteJob<{ file: string }>;

const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    resize: (job: Photo) => `${job.data.file} resized`,
  },
});

// Dials the worker, and again whenever the line drops.
const dialer = dialTcp(executor, { url });
console.log(`Dialling ${url}`);

process.on("SIGTERM", () => void dialer.stop());
