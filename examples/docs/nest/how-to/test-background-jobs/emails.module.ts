import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { EmailsService } from "./emails.service";
import { MailService } from "./mail.service";

@Module({
  imports: [BunJobsModule.registerQueue({ name: "emails" })],
  providers: [EmailsService, MailService],
})
export class EmailsModule {}
