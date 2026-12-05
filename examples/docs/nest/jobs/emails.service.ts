import type { Job } from "@kingsleyweb/bun-jobs";
import type { WelcomeEmail } from "./emails.interface";
import { Process, Processor } from "@kingsleyweb/bun-nest/jobs";

@Processor("emails")
export class EmailsService {
  /** Every email sent so far, newest last. */
  readonly sent: string[] = [];

  @Process("welcome")
  async welcome(job: Job<WelcomeEmail>) {
    await Bun.sleep(200); // a real email takes a while
    this.sent.push(`Welcome, ${job.data.to}`);
  }
}
