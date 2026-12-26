import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { EmailsController } from "./emails.controller";
import { EmailsService } from "./emails.service";
import { MailerService } from "./mailer.service";

/** Three tries: waits of 100 ms, then 200 ms. */
const retries = {
  attempts: 3,
  backoff: { type: "exponential", delay: 100 },
} as const;
const emailOptions = { defaultJobOptions: retries };

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue(
      { name: "emails", options: emailOptions },
      { name: "emails-dead" },
    ),
  ],
  controllers: [EmailsController],
  providers: [EmailsService, MailerService],
})
export class AppModule {}
