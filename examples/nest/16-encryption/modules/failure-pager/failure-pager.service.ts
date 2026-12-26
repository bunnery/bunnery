/** Pages someone for each failed mail job, from the jobs API's live events. */
import type { Page } from "./failure-pager.interface";
import type { EventWire, JobsLive } from "@bunnery/nest/jobs";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { InjectJobsLive, OnJobsLiveEvent } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

/** The provider token of the pager's configuration. */
export const FAILURE_PAGER_CONFIG = Symbol("FAILURE_PAGER_CONFIG");

@Injectable()
export class FailurePagerService {
  /** The pages sent, oldest first. */
  readonly pages: Page[] = [];

  constructor(
    /** The module's client, for its state and its position. */
    @InjectJobsLive() readonly live: JobsLive,
  ) {}

  /** A failed mail job: page someone. */
  @OnJobsLiveEvent([jobsLiveChannels.queue("mail")], { events: ["failed"] })
  failed(event: Extract<EventWire, { type: "failed" }>): void {
    this.pages.push({
      jobId: event.id ?? "",
      message: event.payload.error.message,
    });
  }

  /** A second handler with a bug: it is logged, and the pager goes on. */
  @OnJobsLiveEvent([jobsLiveChannels.queue("mail")], { events: ["failed"] })
  async audit(event: EventWire): Promise<void> {
    await Promise.resolve();
    throw new Error(`the audit log is down (${event.id ?? ""})`);
  }
}
