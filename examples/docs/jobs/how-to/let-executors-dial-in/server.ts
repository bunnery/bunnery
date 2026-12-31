import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";

const jobs = new BunJobs({ namespace: "my-app" });

const gateway = createWorkerGateway({
  jobs,
  basePath: "/jobs-gateway",
  // The executors hold the same secret, at least 32 bytes.
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: { reports: {}, emails: {} },
});

const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
await app.listen(3000);
console.log("Listening on http://localhost:3000/jobs-gateway");

// A job for the executor to run, and its result once it has.
const job = await jobs.queue("reports").add("render", { month: "2026-12" });
for (;;) {
  const now = await jobs.queue("reports").getJob(job.id);
  if (now?.state === "completed") {
    console.log("Report done:", JSON.stringify(now.returnValue));
    break;
  }
  await Bun.sleep(100);
}
