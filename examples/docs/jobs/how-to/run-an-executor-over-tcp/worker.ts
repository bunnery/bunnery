import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "redis", url: "redis://127.0.0.1:6379" },
});

await jobs.queue("reports").add("echo", { month: "2026-12" });

// tcp://127.0.0.1:41235 on the same host, unix:///run/reports.sock for a
// socket, or tcp+tls://reports.internal:7443 between machines.
const url = Bun.env.EXECUTOR_URL ?? "tcp://127.0.0.1:41235";

// The certificate's issuer, when it is your own and not a public one.
const ca = Bun.env.EXECUTOR_CA;

const worker = jobs.remoteWorker("reports", {
  url,
  secret: Bun.env.EXECUTOR_SECRET!,
  ...(ca === undefined ? {} : { tls: { ca: await Bun.file(ca).text() } }),
});

// One session for every job, until the worker is closed.
await worker.run();
