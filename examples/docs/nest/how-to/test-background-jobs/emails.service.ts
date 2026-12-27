import { JobData, Process, Processor } from "@bunnery/nest/jobs";
import { MailService } from "./mail.service";

@Processor("emails")
export class EmailsService {
  constructor(private readonly mail: MailService) {}

  @Process("welcome")
  async welcome(@JobData("to") to: string) {
    if (!to.includes("@")) {
      throw new Error(`Not an email address: ${to}`);
    }
    await this.mail.send(to, "Welcome!");
    return `welcomed ${to}`;
  }
}
