/** Watches the jobs API's failures, over its encrypted live-events socket. */
import type {
  FailureAlert,
  FailureAlertsOptions,
} from "./failure-alerts.interface";
import type { JobsLive, JobsLiveSnapshot } from "@bunnery/jobs/api/contract";
import type {
  BeforeApplicationShutdown,
  OnApplicationBootstrap,
} from "@nestjs/common";
import { createEncryptor } from "@bunnery/encryption";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { Inject, Injectable, Logger } from "@nestjs/common";

/** The injection token of {@link FailureAlertsOptions}. */
export const FAILURE_ALERTS_OPTIONS = Symbol("FAILURE_ALERTS_OPTIONS");

@Injectable()
export class FailureAlertsService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  /** The failures seen so far, oldest first. */
  readonly alerts: FailureAlert[] = [];
  /** Why events may have been missed, each time the socket said so. */
  readonly gaps: string[] = [];
  /** The connection, from bootstrap until shutdown. */
  private live: JobsLive | undefined;
  /** Settles once the server holds the subscription to the failures. */
  ready: Promise<void> = Promise.resolve();
  /** This service's log. */
  private readonly logger = new Logger(FailureAlertsService.name);

  constructor(
    /** Where the jobs API is. */
    @Inject(FAILURE_ALERTS_OPTIONS)
    private readonly options: FailureAlertsOptions,
  ) {}

  /** Connects once the app has started, and subscribes to the failures. */
  onApplicationBootstrap(): void {
    const { url, publicKey, token, queues } = this.options;
    this.live = connectJobsLive({
      url,
      encryptor: createEncryptor({ publicKeys: publicKey }),
      // Bun's WebSocket sends headers: the token goes on the upgrade.
      createSocket: (address, protocols) =>
        new WebSocket(address, {
          protocols: [...protocols],
          headers: { authorization: `Bearer ${token}` },
        }),
    });
    this.ready = this.live.subscribe(
      queues.map((queue) => jobsLiveChannels.queue(queue)),
      {
        events: ["failed"],
        onEvent: (event) => {
          const alert = {
            queue: event.target,
            jobId: event.id ?? "",
            message: event.payload.error.message,
          };
          this.alerts.push(alert);
          this.logger.warn(
            `${alert.queue}/${alert.jobId} failed: ${alert.message}`,
          );
        },
        // Events may have been missed: a real service reads the failed jobs
        // over HTTP here.
        onGap: (gap) => {
          this.gaps.push(gap.reason);
          this.logger.warn(`events may be missing: ${gap.reason}`);
        },
      },
    ).ready;
  }

  /** Where the connection stands. */
  state(): JobsLiveSnapshot {
    return this.live!.snapshot();
  }

  /** Closes the connection before the app stops. */
  beforeApplicationShutdown(): void {
    this.live?.close();
  }
}
