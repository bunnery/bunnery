import type { BunHttpAdapter } from "@bunnery/common";
import type { DriverConfig } from "@bunnery/jobs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createLogger, validate } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { z } from "zod";
import { env } from "./env";
import { onClose } from "./lifecycle";
import { Invalid, Problem } from "./schemas";

/** What the `sendWelcome` job takes: the address to welcome. */
const Welcome = z.object({ email: z.email() });

/** What a finished `sendWelcome` job answers: the address it welcomed. */
const Welcomed = z.object({ sentTo: z.string() });

/** The jobs this app runs, by name: the data each takes and what it answers. */
export interface AppJobs {
  sendWelcome: {
    data: z.infer<typeof Welcome>;
    result: z.infer<typeof Welcomed>;
  };
}

/** A job's state, as `GET /welcome/:id` answers it. */
const JobStatus = z.object({
  id: z.string(),
  state: z.enum([
    "waiting",
    "delayed",
    "active",
    "completed",
    "failed",
    "dead",
    "waiting-children",
  ]),
  attemptsMade: z.number(),
  result: Welcomed.nullable(),
});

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
 * Puts background jobs on the app: a `BunJobs` context with the
 * `sendWelcome` job defined and a worker running it, closed when the app is
 * (`closeApp`), and two routes, one that adds a job and one that reads it.
 * Returns the context, for anything else that adds or reads jobs.
 */
export async function installJobs(
  app: BunHttpAdapter,
  options: {
    /** Whether the jobs publish their events (a job added, finished, failed), which the jobs console shows live. Default `false`. */
    readonly publishEvents?: boolean;
  } = {},
): Promise<BunJobs<AppJobs>> {
  const jobs = new BunJobs<AppJobs>({
    namespace: "app",
    driver: jobsDriver(),
    publishEvents: options.publishEvents ?? false,
    logger: createLogger({ level: env.LOG_LEVEL, name: "jobs" }),
  });

  // A job runs outside the request that added it, and is tried again (up to
  // `attempts` times) when it throws. Send the e-mail here.
  jobs.define(
    "sendWelcome",
    async (job) => {
      await job.log(`welcoming ${job.data.email}`);
      return { sentTo: job.data.email };
    },
    { attempts: 3, schema: { data: Welcome } },
  );
  // start() connects to JOBS_URL, so a wrong one stops the start with its
  // error instead of failing once the app is serving.
  await jobs.start({ concurrency: 2 });
  onClose(app, () => jobs.close());

  app.post(
    "/welcome",
    validate(
      { body: Welcome },
      {
        onFailure: "respond",
        responses: { 202: z.object({ id: z.string() }), 400: Invalid },
      },
    ),
    async (req, res) => {
      const job = await jobs.now("sendWelcome", { email: req.body.email });
      res.status(202).json({ id: job.id });
    },
  );

  app.get(
    "/welcome/:id",
    validate(
      { params: z.object({ id: z.string().min(1).max(200) }) },
      { responses: { 200: JobStatus, 404: Problem } },
    ),
    async (req, res) => {
      const job = await jobs.queue("jobs").getJob(req.params.id);
      if (!job || job.name !== "sendWelcome") {
        res.status(404).json({ error: "There is no such job." });
        return;
      }
      res.json({
        id: job.id,
        state: job.state,
        attemptsMade: job.attemptsMade,
        result:
          job.state === "completed" ? Welcomed.parse(job.returnValue) : null,
      });
    },
  );

  return jobs;
}
