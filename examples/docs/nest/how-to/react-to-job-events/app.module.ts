import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { AuditService } from "./audit.service";
import { EmailsService } from "./emails.service";
import { EventsController } from "./events.controller";
import { HeardService } from "./heard.service";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "file", root: "./jobs" },
      publishEvents: true,
    }),
    BunJobsModule.registerQueue({ name: "emails" }),
  ],
  controllers: [EventsController],
  providers: [HeardService, EmailsService, AuditService],
})
export class AppModule {}
