import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { ReportsService } from "./reports.service";

@Module({
  imports: [
    BunJobsModule.forRoot({ namespace: "my-app", driver: { type: "memory" } }),
    BunJobsModule.registerRunner({
      id: "report",
      file: new URL("./runners/report.ts", import.meta.url),
      // At the top of every hour, and whenever trigger() asks.
      schedule: "0 * * * *",
      // A fresh child process for each run.
      executionMode: "child-process",
      // A run still going after five seconds is stopped. The time counts
      // from the start of its process, loading the script included.
      timeout: 5000,
      closeTimeout: 500,
    }),
  ],
  providers: [ReportsService],
})
export class AppModule {}
