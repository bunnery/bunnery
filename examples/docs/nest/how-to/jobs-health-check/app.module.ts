import { BunJobsModule } from "@bunnery/nest/jobs";
import { BunJobsHealthModule } from "@bunnery/nest/jobs/terminus";
import { Module } from "@nestjs/common";
import { EmailsService } from "./emails.service";
import { HealthController } from "./health.controller";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue({ name: "emails" }),
    BunJobsHealthModule,
  ],
  controllers: [HealthController],
  providers: [EmailsService],
})
export class AppModule {}
