import type { BunQueue } from "@bunnery/jobs";
import type { JobsEventOf } from "@bunnery/nest/jobs";
import type { WelcomeEmail } from "./emails.interface";
import { InjectQueue, OnJobsEvent } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";
import { HeardService } from "./heard.service";

type Added = JobsEventOf<"queue", "added">;

/** A new job on the emails queue, from any process. */
const newEmail = {
  kind: "queue",
  type: "added",
  target: "emails",
} as const;

@Injectable()
export class AuditService {
  constructor(
    @InjectQueue("emails")
    private readonly emails: BunQueue<WelcomeEmail>,
    private readonly heard: HeardService,
  ) {}

  @OnJobsEvent(newEmail)
  async added(event: Added) {
    const job = await this.emails.getJob(event.payload.id);
    if (job) this.heard.added.push(job.data.to);
  }
}
