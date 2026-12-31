import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { BunJobsGatewayModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";

// A gateway made before the module, for a context made by hand.
const jobs = new BunJobs({ namespace: "my-app" });
const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
  queues: { reports: {} },
});

@Module({ imports: [BunJobsGatewayModule.forRoot({ gateway })] })
export class GatewayModule {}
