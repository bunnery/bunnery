import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import process from "node:process";

const jobs = new BunJobs({ namespace: "my-app" });
const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: { reports: {}, emails: {} },
});
const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
await app.listen(3000);
console.log("Listening on http://localhost:3000/jobs-gateway");

// On a deploy, the platform sends SIGTERM: /healthz answers 503 at once,
// so the load balancer sends new executors to the other hosts.
async function shutdown() {
  await gateway.close();
  await app.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
