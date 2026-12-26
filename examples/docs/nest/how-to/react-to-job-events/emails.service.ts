import type { Job } from "@bunnery/jobs";
import type { WelcomeEmail } from "./emails.interface";
import { OnWorkerEvent, Process, Processor } from "@bunnery/nest/jobs";
import { HeardService } from "./heard.service";

@Processor("emails")
export class EmailsService {
  constructor(private readonly heard: HeardService) {}

  @Process("welcome")
  welcome(job: Job<WelcomeEmail>) {
    if (job.data.to.endsWith("@gone.example.com")) {
      throw new Error(`no mailbox for ${job.data.to}`);
    }
    return job.data.to;
  }

  @OnWorkerEvent("completed")
  completed(_job: Job, result: unknown) {
    this.heard.sent.push(String(result));
  }

  @OnWorkerEvent("dead")
  died(_job: Job, error: Error) {
    this.heard.dead.push(error.message);
  }
}
