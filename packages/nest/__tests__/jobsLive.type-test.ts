/**
 * What the types of `BunJobsLiveModule` and `@OnJobsLiveEvent()` catch.
 * Checked by `bun run check`; each `@ts-expect-error` is its own negative
 * control (TS2578 when unused).
 */
import type { EventWire, JobsLive } from "../lib/jobs/index";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import {
  BunJobsLiveModule,
  InjectJobsLive,
  OnJobsLiveEvent,
} from "../lib/jobs/index";

export class LiveListeners {
  constructor(@InjectJobsLive() readonly live: JobsLive) {}

  @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], { events: ["failed"] })
  failed(event: Extract<EventWire, { type: "failed" }>) {
    return event.payload.error.message;
  }

  @OnJobsLiveEvent([jobsLiveChannels.queues])
  any(event: EventWire) {
    return event.type;
  }

  // @ts-expect-error a completed event is not a failed one
  @OnJobsLiveEvent([jobsLiveChannels.queues], { events: ["completed"] })
  wrong(event: Extract<EventWire, { type: "failed" }>) {
    return event;
  }

  // @ts-expect-error not an event type
  @OnJobsLiveEvent([jobsLiveChannels.queues], { events: ["finished"] })
  unknownType() {}
}

BunJobsLiveModule.forRoot({ url: "wss://jobs.example/ws", global: true });
BunJobsLiveModule.forRoot({
  url: "wss://jobs.example/ws",
  resumeFrom: { epoch: "e1", seq: 4 },
});
BunJobsLiveModule.forRootAsync({
  inject: ["config"],
  useFactory: (url: string) => ({ url }),
});
// @ts-expect-error url is required
BunJobsLiveModule.forRoot({ global: true });
