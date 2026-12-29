import type { Job } from "@bunnery/jobs";
import type { WelcomeEmail } from "./emails.interface";
import { OnWorkerEvent, Process, Processor } from "@bunnery/nest/jobs";
import { HeardService } from "./heard.service";

@Processor("emails")
export class EmailsService {
  constructor(private readonly heard: HeardService) {}

  @Process<string>("welcome")
  welcome(job: Job<WelcomeEmail>): string {
    if (job.data.to.endsWith("@gone.example.com")) {
      throw new Error(`no mailbox for ${job.data.to}`);
    }
    return job.data.to;
  }

  @OnWorkerEvent<WelcomeEmail, string, "completed">("completed")
  completed(_job: Job<WelcomeEmail, string>, result: string) {
    this.heard.sent.push(result);
  }

  @OnWorkerEvent<WelcomeEmail, string, "dead">("dead")
  died(_job: Job<WelcomeEmail, string>, error: Error) {
    this.heard.dead.push(error.message);
  }
}
