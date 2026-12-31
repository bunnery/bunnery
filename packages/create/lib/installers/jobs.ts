/** The `jobs` module: background jobs on @bunnery/jobs, with a worker in the app. */
import type { Installer } from "../installer";

/** The setting that says where the jobs are kept. */
export const JOBS_URL = "JOBS_URL";

/** @bunnery/jobs: a job defined, a worker running it, and the routes that add and read one. */
export const jobsModule: Installer = (selection) => {
  const nest = selection.base === "nest";
  return {
    templates: [nest ? "modules-nest/jobs" : "modules/jobs"],
    dependencies: ["@bunnery/jobs"],
    snippets: {
      imports: [
        nest
          ? 'import { JobsModule } from "./jobs/jobs.module";'
          : 'import { installJobs } from "./jobs";',
      ],
      // The ui module mounts the jobs console over the context, so it keeps
      // it, and the console shows the jobs' events live.
      install: [
        nest
          ? "JobsModule,"
          : selection.modules.includes("ui")
            ? "const jobs = await installJobs(app, { publishEvents: true });"
            : "await installJobs(app);",
      ],
      env: [`${JOBS_URL}: z.string().min(1).optional(),`],
    },
    env: {
      title: "Jobs",
      keys: [
        {
          name: JOBS_URL,
          description:
            "Where the background jobs are kept (src/jobs.ts). Unset, they are kept in this process's memory: lost on a restart, and run by this process alone.\nA Redis URL keeps them on Redis; any other is a SQL database, whose tables are created on the first start.",
          requirement: {
            kind: "optional-off",
            unset: "jobs are kept in memory",
          },
          values:
            "a redis:// or rediss:// URL, a postgres://, mysql:// or mariadb:// URL, or a SQLite file's path",
          example: "redis://127.0.0.1:6379",
        },
      ],
    },
    packages: [
      "**@bunnery/jobs**: background jobs, run by a worker in the app, retried when they fail (https://bunnery.kingsleyweb.net/jobs/).",
    ],
    layout: nest
      ? [
          '`src/jobs/`: `JobsModule` on @bunnery/nest\'s `BunJobsModule`, the `jobs` queue (`WelcomeQueue`), its worker (`JobsService`, whose `@Process("sendWelcome")` runs the job), and `POST /welcome` and `GET /welcome/:id`.',
        ]
      : [
          "`src/jobs.ts`: the jobs the app runs (`sendWelcome`), the worker, and `POST /welcome` and `GET /welcome/:id`.",
        ],
    rules: [
      nest
        ? "**A job is handled in `src/jobs/jobs.service.ts`** by a `@Process(name)` method of the `@Processor` class, and named in `WelcomeQueue`'s type (`jobs.interface.ts`), which checks `queue.add()`. A handler must be safe to run twice: a job is tried again when it throws, and after a crash."
        : "**A job is defined in `src/jobs.ts`** with `jobs.define(name, handler, { schema })` and named in `AppJobs`, which types `jobs.now()`. A handler must be safe to run twice: a job is tried again when it throws, and after a crash.",
    ],
    nextSteps: [
      "Jobs are kept in memory until JOBS_URL in .env names a Redis or SQL server.",
    ],
  };
};
