import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";

const jobs = new BunJobs({ namespace: "my-app" });

const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: { reports: {} },
});

Bun.serve({
  port: 3000,
  async fetch(req, server) {
    // null: not an executor's dial; undefined: upgraded; else a refusal.
    const answer = await gateway.upgrade(req, server);
    if (answer === undefined) return undefined;
    if (answer !== null) return answer;
    return new Response("The app's own page");
  },
  websocket: gateway.handler,
});
console.log("Listening on http://localhost:3000");

const job = await jobs.queue("reports").add("render", { month: "2026-12" });
for (;;) {
  const now = await jobs.queue("reports").getJob(job.id);
  if (now?.state === "completed") {
    console.log("Report done:", JSON.stringify(now.returnValue));
    break;
  }
  await Bun.sleep(100);
}
