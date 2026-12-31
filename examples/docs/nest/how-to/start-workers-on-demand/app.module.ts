import { localCompute } from "@bunnery/jobs/provider";
import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { EmailsController } from "./emails.controller";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "file", root: "./jobs" },
    }),
    // No worker here: one is started when jobs wait.
    BunJobsModule.registerQueue({
      name: "emails",
      summon: {
        summoner: localCompute({ entry: "./worker.ts", maxUnits: 1 }),
      },
    }),
  ],
  controllers: [EmailsController],
})
export class AppModule {}
