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
await app.listen(4000);

// What the health check sees once the gateway is closing or closed.
await gateway.close();
const health = await fetch("http://localhost:4000/jobs-gateway/healthz");
console.log(health.status, await health.text());
await app.close();
await jobs.close();
