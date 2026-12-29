import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";

const jobs = new BunJobs({ namespace: "my-app" });
const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: { reports: {} },
});
const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
await app.listen(3000);
console.log("Listening on http://localhost:3000/jobs-gateway");

const reports = jobs.queue("reports");
const job = await reports.add("render", { month: "2026-12" });
while ((await reports.getJob(job.id))?.state !== "active") {
  await Bun.sleep(50);
}
console.log("A job is running. Closing the gateway");

// Refuses new executors at once, then waits for the job in flight.
const closing = gateway.close();
const health = await fetch("http://localhost:3000/jobs-gateway/healthz");
console.log("Health check while closing:", health.status);
await closing;
console.log("Closed. The job is", (await reports.getJob(job.id))?.state);
await app.close();
await jobs.close();
