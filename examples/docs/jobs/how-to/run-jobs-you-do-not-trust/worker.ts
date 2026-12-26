import { BunQueueWorker } from "@bunnery/jobs";

export const worker = new BunQueueWorker("scripts", "./processor.ts", {
  namespace: "my-app",
  driver: { type: "redis", url: "redis://127.0.0.1:6379" },
  target: {
    kind: "container",
    // Your image, with @bunnery/jobs and processor.ts in it. Pin it by digest.
    image: "ghcr.io/acme/job-runner:1.0.0",
    processor: "/app/processor.ts",
    // gVisor: a kernel of its own between the job and the host's.
    runtime: "runsc",
    limits: { memory: "256m", cpus: 1, pids: 128, tmpfs: "64m" },
  },
});

// Checks the engine, the runtime, the image and a probe container first.
await worker.run();
