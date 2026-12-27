/**
 * What the types of `@Processor`, `@Process`, `@DefineJob`, `JobsHost`,
 * `@InjectWorker`, `registerWorker` and `registerRemoteWorker` catch. Checked by `bun run check`; each
 * `@ts-expect-error` is its own negative control (TS2578 when unused).
 */
import type { BunQueueWorker, Job, ProcessorContext } from "@bunnery/jobs";
import type { WorkerRef } from "../lib/jobs/index";
import { applyDecorators, Scope } from "@nestjs/common";
import { z } from "zod";
import {
  BunJobsModule,
  DefineJob,
  InjectWorker,
  JobsHost,
  Process,
  Processor,
} from "../lib/jobs/index";

interface Email {
  to: string;
}

/* The options. Everything a worker takes, and where it belongs in Nest. */
Processor("q");
Processor("q", {
  concurrency: 5,
  scope: Scope.REQUEST,
  context: "billing",
  deadLetterQueue: "dead",
  schema: { data: z.object({ to: z.string() }) },
});
// @ts-expect-error -- the module owns the context's namespace
Processor("q", { namespace: "n" });
// @ts-expect-error -- the module owns the driver
Processor("q", { driver: {} });
// @ts-expect-error -- the module starts the worker
Processor("q", { autorun: true });
// @ts-expect-error -- a queue's name or its token class
Processor(1);

Process();
Process("x");
Process("x", { concurrency: 2, rate: { max: 1, duration: "1 minute" } });
// @ts-expect-error -- a job name
Process(1);
// @ts-expect-error -- a limit on the name, not the worker's options
Process("x", { lockDuration: 1000 });

DefineJob("x", { attempts: 3, backoff: { type: "fixed", delay: 1 } });
DefineJob("x", { concurrency: 2, context: "billing" });
// @ts-expect-error -- a job option @bunnery/jobs does not have
DefineJob("x", { nope: 1 });

/* JobsHost states what it handles, and hands back a worker of those types. */
export class Host extends JobsHost<Email, string> {
  process(job: Job<Email, string>, ctx: ProcessorContext): string {
    return `${job.data.to}:${ctx.attempt}`;
  }

  typed(): BunQueueWorker<Email, string> {
    return this.worker;
  }
}

export class WrongData extends JobsHost<Email, string> {
  // @ts-expect-error -- not the host's data type
  process(job: Job<{ count: number }, string>): string {
    return String(job.data.count);
  }
}

export class WrongResult extends JobsHost<Email, string> {
  // @ts-expect-error -- not the host's result type
  process(): number {
    return 1;
  }
}

// @ts-expect-error -- `process` is abstract
export class NoProcess extends JobsHost<Email, string> {}

/* The handle. */
export class Ops {
  constructor(
    @InjectWorker("q") readonly byName: WorkerRef,
    @InjectWorker(Host) readonly byClass: WorkerRef<Email, string>,
  ) {}

  worker(): BunQueueWorker<Email, string> {
    return this.byClass.worker;
  }
}
// @ts-expect-error -- a class or a queue's name
InjectWorker(1);

/* The module's options, on both forms. */
BunJobsModule.forRoot({
  namespace: "n",
  autoStart: false,
  shutdown: { timeout: 1_000, force: false },
  registryWorker: { concurrency: 2 },
});
// @ts-expect-error -- a duration in milliseconds
BunJobsModule.forRoot({ namespace: "n", shutdown: { timeout: "1 second" } });

/* registerWorker takes a file, not a function. */
BunJobsModule.registerWorker({
  queue: "q",
  processor: new URL("./p.ts", import.meta.url),
  options: { target: "child-process", concurrency: 2 },
});
// @ts-expect-error -- `processor` is required
BunJobsModule.registerWorker({ queue: "q" });
BunJobsModule.registerWorker({
  queue: "q",
  // @ts-expect-error -- a file: a function cannot cross to another process
  processor: () => {},
});

/* registerRemoteWorker takes a target and the worker's options beside it. */
const secret = "type-test-secret-0123456789abcdef";
BunJobsModule.registerRemoteWorker({
  queue: "q",
  target: { url: "https://worker.example.com/jobs", secret },
  concurrency: 2,
});
// @ts-expect-error -- `target` is required
BunJobsModule.registerRemoteWorker({ queue: "q" });
BunJobsModule.registerRemoteWorker({
  queue: "q",
  target: { url: "https://worker.example.com/jobs", secret },
  // @ts-expect-error -- the options sit beside `target`, not under `options`
  options: { concurrency: 2 },
});
BunJobsModule.registerRemoteWorker({
  queue: "q",
  target: {
    // @ts-expect-error -- the target is the endpoint itself: no other `kind`
    kind: "child-process",
    url: "https://worker.example.com/jobs",
    secret,
  },
});
BunJobsModule.registerRemoteWorker({
  queue: "q",
  target: { url: "https://worker.example.com/jobs", secret },
  // @ts-expect-error -- the module starts it: `autorun` is not the caller's
  autorun: false,
});
BunJobsModule.registerRemoteWorkerAsync({
  queue: "q",
  inject: ["CONFIG"],
  useFactory: async (config: { secret: string }) => ({
    target: { url: "https://worker.example.com/jobs", secret: config.secret },
    pollInterval: 10,
  }),
});
BunJobsModule.registerRemoteWorkerAsync({
  queue: "q",
  // @ts-expect-error -- the factory answers with the target
  useFactory: () => ({ concurrency: 2 }),
});

/* registerRemoteRunner takes an id, a target and the runner's options beside them. */
BunJobsModule.registerRemoteRunner({
  id: "nightly",
  target: { url: "https://reports.example.com/jobs", secret },
  schedule: "0 2 * * *",
  timeout: 60_000,
});
// @ts-expect-error -- `target` is required
BunJobsModule.registerRemoteRunner({ id: "nightly" });
BunJobsModule.registerRemoteRunner({
  id: "nightly",
  target: { url: "https://reports.example.com/jobs", secret },
  // @ts-expect-error -- a remote runner runs no file here
  file: "./nightly.ts",
});
BunJobsModule.registerRemoteRunner({
  id: "nightly",
  target: { url: "https://reports.example.com/jobs", secret },
  // @ts-expect-error -- its mode is fixed by how it is made
  executionMode: "in-process",
});
BunJobsModule.registerRemoteRunner({
  id: "nightly",
  target: {
    url: "https://reports.example.com/jobs",
    secret,
    // @ts-expect-error -- a run goes alone: there is no batch
    batch: 4,
  },
});
BunJobsModule.registerRemoteRunnerAsync({
  id: "nightly",
  inject: ["CONFIG"],
  useFactory: async (config: { secret: string }) => ({
    target: { url: "https://reports.example.com/jobs", secret: config.secret },
    schedule: "0 2 * * *",
  }),
});
BunJobsModule.registerRemoteRunnerAsync({
  id: "nightly",
  // @ts-expect-error -- the factory answers with the target
  useFactory: () => ({ schedule: "0 2 * * *" }),
});

/* `@DefineJob` and the plain `@Process` check what the method answers with. */
export class ResultChecked {
  /** Answers with the declared string. */
  @DefineJob<string>("declared")
  async declared(job: Job<Email>): Promise<string> {
    return job.data.to;
  }

  // @ts-expect-error -- the decorator declares a string result
  @DefineJob<string>("declaredBad")
  async declaredBad(): Promise<number> {
    return 1;
  }

  /** Answers with the declared result, which the result schema takes. */
  @DefineJob<number>("fromSchema", { schema: { result: z.number() } })
  fromSchema(): number {
    return 1;
  }

  // @ts-expect-error -- the result schema takes a number, not the declared string
  @DefineJob<string>("fromSchemaBad", { schema: { result: z.number() } })
  async fromSchemaBad(): Promise<string> {
    return "x";
  }

  /** With neither, any method fits, as before. */
  @DefineJob("free", { attempts: 2 })
  async free(_job: Job<Email>, _ctx: ProcessorContext): Promise<boolean> {
    return true;
  }

  /** The plain `@Process`, with a declared result. */
  @Process<string>("welcome")
  async welcome(job: Job<Email>): Promise<string> {
    return job.data.to;
  }

  // @ts-expect-error -- the plain form's declared result is a string
  @Process<string>("welcomeBad")
  welcomeBad(): boolean {
    return true;
  }
}

/* Still a method decorator where Nest composes them. */
export const composed = applyDecorators(
  DefineJob("composed", { attempts: 2 }),
  Process("composed"),
);
