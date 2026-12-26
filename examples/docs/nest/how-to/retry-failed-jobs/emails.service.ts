import type { Job } from "@bunnery/jobs";
import type { WelcomeEmail } from "./emails.interface";
import { Process, Processor, UnrecoverableOn } from "@bunnery/nest/jobs";
import { UseFilters } from "@nestjs/common";
import { MailboxGoneError, MailerService } from "./mailer.service";

@Processor("emails", { deadLetterQueue: "emails-dead" })
@UseFilters(UnrecoverableOn(MailboxGoneError))
export class EmailsService {
  constructor(private readonly mailer: MailerService) {}

  @Process("welcome")
  welcome(job: Job<WelcomeEmail>) {
    this.mailer.send(job.data.to);
    return `sent to ${job.data.to}`;
  }
}
