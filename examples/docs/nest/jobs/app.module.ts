import { BunJobsModule } from "@kingsleyweb/bun-nest/jobs";
import { Module } from "@nestjs/common";
import { EmailsService } from "./emails.service";
import { SignupsController } from "./signups.controller";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue({ name: "emails" }),
  ],
  controllers: [SignupsController],
  providers: [EmailsService],
})
export class AppModule {}
