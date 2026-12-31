import type { EventWire } from "@bunnery/jobs/api/contract";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { OnJobsLiveEvent } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

/** Pages someone for each mail job that fails in the mail service. */
@Injectable()
export class FailureAlertsService {
  @OnJobsLiveEvent([jobsLiveChannels.queue("mail")], { events: ["failed"] })
  failed(event: Extract<EventWire, { type: "failed" }>): void {
    // Your pager, chat or incident tool goes here.
    console.log(`page: a mail job failed: ${event.payload.error.message}`);
  }
}
