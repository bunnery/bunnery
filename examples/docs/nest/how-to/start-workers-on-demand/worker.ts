import "reflect-metadata";
import { BunJobsModule, runSummonedApplication } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { EmailsProcessor } from "./emails.processor";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "file", root: "./jobs" },
    }),
  ],
  providers: [EmailsProcessor],
})
class WorkerModule {}

// Runs the queue's jobs, and exits once it has had none for 2 s.
await runSummonedApplication(WorkerModule, {
  idleFor: 2000,
  nest: { logger: ["error", "warn"] },
});
