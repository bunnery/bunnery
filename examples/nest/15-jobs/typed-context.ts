/**
 * A typed `BunJobs<AppJobs>` in a Nest application, asserted: borrowed with
 * `forRoot({ jobs, token })` with no cast, injected as its own class, and
 * `@DefineJob` handlers registered beside the typed definitions by
 * `jobs.defineByName()`.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/typed-context.ts
 * ```
 *
 * - **`class AppJobsContext extends BunJobs<AppJobs> {}`** is the typed
 *   context's class. `forRoot({ jobs, token: AppJobsContext })` takes the
 *   instance and the class as they are: the module types them as a
 *   `BunJobsModuleContext`, the members of `BunJobs` it calls, none of which
 *   depends on the job map.
 * - **Injected by its class**, the context keeps its checks: `now("welcome",
 *   …)` takes only a `welcome` payload, and an undeclared name or a wrong
 *   payload is a compile error (the `@ts-expect-error` line, proved by
 *   `bun scripts/typecheck.ts`). At run time only a schema checks a payload.
 * - **A `@DefineJob` name the map does not declare** still runs: the module
 *   registers it with `jobs.defineByName()`, its data checked by the
 *   decorator's `schema`, which refuses a wrong payload where it is added.
 *   `@DefineJob<void>` makes the compiler check the method's return too.
 *
 * Decorators on constructor parameters need the working directory's
 * `tsconfig.json` (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { Job } from "@bunnery/jobs";
import { noopLogger } from "@bunnery/common";
import { BunJobs, JobDataValidationError } from "@bunnery/jobs";
import { BunJobsModule, DefineJob } from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { z } from "zod";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/** The jobs this service declares, by name. */
interface AppJobs {
  /** A welcome email: the recipient in, the message out. */
  welcome: { data: { to: string }; result: string };
}

/** The typed context's class: the injection token and the type at once. */
class AppJobsContext extends BunJobs<AppJobs> {}

/** The audit job's payload, checked where it is added and before it runs. */
const AuditEntry = z.object({ action: z.string().min(1) });

/** What each handler did, in order. */
const done: string[] = [];

/** The typed context, built by the application and borrowed by the module. */
const jobs = new AppJobsContext({
  namespace: "examples-nest-typed-context",
  driver: { type: "memory" },
  logger: noopLogger,
});
jobs.define("welcome", (job) => {
  done.push(`welcome:${job.data.to}`);
  return `Welcome, ${job.data.to}`;
});

@Injectable()
class AuditJobs {
  /** A name `AppJobs` does not declare: the module defines it by name. */
  @DefineJob<void>("audit", { schema: { data: AuditEntry } })
  audit(job: Job<z.infer<typeof AuditEntry>>) {
    done.push(`audit:${job.data.action}`);
  }
}

@Injectable()
class Signup {
  constructor(
    /** The typed context, injected by its class. */
    readonly jobs: AppJobsContext,
  ) {}

  /** Adds a welcome email: the payload checked by the job map. */
  welcome(to: string) {
    return this.jobs.now("welcome", { to });
  }
}

@Module({
  imports: [BunJobsModule.forRoot({ jobs, token: AppJobsContext })],
  providers: [AuditJobs, Signup],
})
class AppModule {}

title("A typed BunJobs<AppJobs> in Nest: no cast, defineByName");

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: false,
});
try {
  step("The borrowed context, injected as its class");

  const signup = app.get(Signup);
  check(
    "the token class gives the instance the application built",
    signup.jobs === jobs,
  );
  check("and so does the class BunJobs", Object.is(app.get(BunJobs), jobs));

  step("A typed job, defined by the application");

  await signup.welcome("ada@example.com");
  await waitFor("the welcome job", () =>
    done.includes("welcome:ada@example.com"),
  );
  check("the typed handler ran", done.includes("welcome:ada@example.com"));
  // The job map is a compile-time check: the compiler refuses this payload,
  // and at run time nothing does, since `welcome` has no schema.
  // @ts-expect-error `to` is a string
  await signup.jobs.now("welcome", { to: 42 });
  await waitFor("the forced job", () => done.includes("welcome:42"));
  check(
    "a payload forced past the compiler is NOT refused without a schema",
    done.includes("welcome:42"),
  );

  step("A @DefineJob name the map does not declare");

  checkEqual(
    "the module defined it by name, beside the typed definition",
    jobs
      .definitions()
      .map(({ name }): string => name)
      .toSorted(),
    ["audit", "welcome"],
  );
  // The registry queue, viewed with the audit job's payload: what its schema takes.
  const registry = jobs.queue<z.input<typeof AuditEntry>, void>("jobs");
  await registry.add("audit", { action: "sign-in" });
  await waitFor("the audit job", () => done.includes("audit:sign-in"));
  check("its handler ran", done.includes("audit:sign-in"));
  await checkRejects(
    "the decorator's schema refuses a wrong payload where it is added",
    () => registry.add("audit", { action: "" }),
    { name: JobDataValidationError.name },
  );
} finally {
  await app.close();
  await jobs.close();
}
summary();
