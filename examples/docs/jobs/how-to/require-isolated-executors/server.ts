import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";

const jobs = new BunJobs({
  namespace: "my-app",
  // Prints the warnings alone, as plain lines.
  logger: (event) => {
    if (event.level === "warn") console.log(event.message);
  },
});

const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: {
    // Only executors that declare a container with no network.
    uploads: { requireIsolation: { boundary: "container", egress: "none" } },
  },
});
const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
await app.listen(3000);
console.log("Listening on http://localhost:3000/jobs-gateway");

const job = await jobs.queue("uploads").add("scan", { file: "report.pdf" });
for (;;) {
  const now = await jobs.queue("uploads").getJob(job.id);
  if (now?.state === "completed") {
    console.log("Scanned:", JSON.stringify(now.returnValue));
    break;
  }
  await Bun.sleep(100);
}
