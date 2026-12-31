import type { DriverConfig, Job } from "@bunnery/jobs";
import type { OnModuleInit } from "@nestjs/common";
import type { JobStatus, Welcome, Welcomed } from "./jobs.dto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Inject } from "@nestjs/common";
import { Process, Processor } from "@bunnery/nest/jobs";
import { env } from "../env";
import { WelcomedDto } from "./jobs.dto";
import { WelcomeQueue } from "./jobs.interface";

/**
 * Where the jobs are kept, from `JOBS_URL`: in this process's memory when it
 * is unset (lost on a restart, and seen by this process alone), on Redis for
 * a `redis://` or `rediss://` URL, and in a SQL database for any other
 * (`postgres://`, `mysql://`, `mariadb://`, or a SQLite file's path, whose
 * folder is made when missing).
 */
export function jobsDriver(
  url: string | undefined = env.JOBS_URL,
): DriverConfig {
  if (url === undefined) return { type: "memory" };
  if (/^rediss?:/i.test(url)) return { type: "redis", url };
  // The file, as Bun's SQLite client reads it: after sqlite:, file: and their //.
  const file = url.replace(/^(?:sqlite|file):(?:\/\/)?/i, "");
  // A scheme has two letters or more: `C:\data\jobs.sqlite` is a Windows path.
  if (!/^[a-z][\d+.a-z-]+:/i.test(file) && file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  return { type: "sql", url };
}

/**
 * The `jobs` queue's worker and the app's way into it: `sendWelcome` runs
 * outside the request that added it, and is tried again (up to `attempts`
 * times, `jobs.module.ts`) when it throws. Its worker starts when the app
 * does, and drains when it closes.
 */
@Processor(WelcomeQueue, { concurrency: 2 })
export class JobsService implements OnModuleInit {
  constructor(@Inject(WelcomeQueue) private readonly queue: WelcomeQueue) {}

  /** Reaching the queue connects to `JOBS_URL` now, so a wrong one stops the start with its error instead of failing once the app is serving. */
  async onModuleInit(): Promise<void> {
    await this.queue.count();
  }

  /** Welcomes the job's address. Send the e-mail here. */
  @Process("sendWelcome")
  async sendWelcome(job: Job<Welcome, Welcomed>): Promise<Welcomed> {
    await job.log(`welcoming ${job.data.email}`);
    return { sentTo: job.data.email };
  }

  /** Adds a `sendWelcome` job for `email`; resolves its id. */
  async welcome(email: string): Promise<string> {
    const job = await this.queue.add("sendWelcome", { email });
    return job.id;
  }

  /** Job `id`'s state, or `undefined` when there is no such `sendWelcome` job. */
  async status(id: string): Promise<JobStatus | undefined> {
    const job = await this.queue.getJob(id);
    if (!job || job.name !== "sendWelcome") return undefined;
    return {
      id: job.id,
      state: job.state,
      attemptsMade: job.attemptsMade,
      result:
        job.state === "completed" ? WelcomedDto.parse(job.returnValue) : null,
    };
  }
}
