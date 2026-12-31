import { BunJobs } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { BunJobsGatewayModule, BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";

@Module({
  imports: [
    BunJobsModule.forRoot({ namespace: "my-app", driver: { type: "memory" } }),
    // Built once the jobs context exists, which it injects.
    BunJobsGatewayModule.forRootAsync({
      inject: [BunJobs],
      useFactory: (jobs: BunJobs) => ({
        gateway: createWorkerGateway({
          jobs,
          keys: [{ kid: "2026-12", secret: Bun.env.GATEWAY_SECRET! }],
          queues: { reports: {} },
        }),
      }),
    }),
  ],
})
export class AppModule {}
