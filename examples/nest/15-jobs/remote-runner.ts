/**
 * A remote runner in a Nest application, asserted:
 * `BunJobsModule.registerRemoteRunner()` and `registerRemoteRunnerAsync()`,
 * with the runs happening on a remote executor over a real socket.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-runner.ts
 * ```
 *
 * A remote runner keeps its schedule, its history, its overlap rules and
 * stop and kill here, while each run happens on an executor elsewhere: the
 * handler that `createRemoteExecutor({ runs })` registered under the
 * runner's id. Registered with `registerRemoteRunner({ id, target,
 * ...options })`, it starts at bootstrap with the application's other
 * runners and stops with them; `@InjectRunner(id)` injects it and
 * `@OnRunnerEvent(id, event)` hears it.
 *
 * It checks:
 *
 * 1. `registerRemoteRunner`: a run triggered through the injected runner
 *    happens on the executor, records `mode: "remote"` and its result, and
 *    `@OnRunnerEvent` hears it finish; the runner's options sit beside
 *    `target`; `app.close()` stops it.
 * 2. `registerRemoteRunnerAsync`: the target built from an injected
 *    configuration service, so the secret comes from the environment.
 * 3. What the boot refuses: an id another runner already has, a secret the
 *    configuration lacks or one shorter than 32 bytes, and an async factory
 *    that answers with nothing.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { BunRunner, RunRecord } from "@bunnery/jobs";
import type { INestApplication, Type } from "@nestjs/common";
import process from "node:process";
import { RemoteRunner } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { BunHttpAdapter } from "@bunnery/nest";
import { BunJobsModule, InjectRunner, OnRunnerEvent } from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/**
 * The key both sides sign with: at least 32 bytes. A real one comes from
 * each side's environment; `openssl rand -base64 48` makes one.
 */
const SECRET = "example-secret-not-a-real-one-0123456789";

// --- the executor: anywhere that serves HTTP ---------------------------------

const executor = createRemoteExecutor({
  secret: SECRET,
  name: "reports-executor",
  runs: {
    "nightly-report": async (run) => {
      const { day } = (run.args ?? { day: "today" }) as { day: string };
      await run.log(`building the report for ${day} on the executor`);
      return { day, rows: 3 };
    },
  },
});
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: executor });
// http: to a loopback address only; anywhere else the target needs https:.
const executorUrl = `http://127.0.0.1:${server.port}/jobs`;

// --- the runner side: the Nest application ------------------------------------

let namespaces = 0;
/** The context's options: a namespace of its own per application. */
function contextOptions() {
  return {
    namespace: `nest-remote-runner-${process.pid}-${++namespaces}`,
    driver: { type: "memory" as const },
  };
}

/** The runs `@OnRunnerEvent` heard finish. */
const heard: RunRecord[] = [];

/** Triggers the report and hears it finish. */
@Injectable()
class ReportsService {
  constructor(@InjectRunner("nightly-report") readonly runner: BunRunner) {}

  @OnRunnerEvent("nightly-report", "finished")
  onFinished(record: RunRecord) {
    heard.push(record);
  }

  /** Runs the report now and resolves with its history entry. */
  async runNow(day: string): Promise<RunRecord> {
    const outcome = await this.runner.trigger({ args: { day } });
    if (outcome.outcome !== "started") {
      throw new Error(`the run did not start: ${JSON.stringify(outcome)}`);
    }
    const entry = async () =>
      (await this.runner.history(10)).find(
        (run) => run.runId === outcome.runId,
      );
    await waitFor(`run ${outcome.runId} finished`, async () => {
      const run = await entry();
      return run !== undefined && run.status !== "running";
    });
    return (await entry())!;
  }
}

/** A module class with the given metadata. */
function moduleOf(metadata: Parameters<typeof Module>[0]): Type<unknown> {
  class AppModule {}
  Module(metadata)(AppModule);
  return AppModule;
}

/** Boots an application; a refusal throws rather than exits. */
async function boot(module: Type<unknown>): Promise<INestApplication> {
  const app = await NestFactory.create(module, new BunHttpAdapter(), {
    logger: false,
    abortOnError: false,
  });
  await app.init();
  return app;
}

title("A remote runner in a Nest application");

const closers: (() => Promise<unknown>)[] = [
  async () => await server.stop(true),
];
try {
  step("1. registerRemoteRunner: the run happens on the executor");
  const first = await boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteRunner({
          id: "nightly-report",
          target: { url: executorUrl, secret: SECRET },
          // The runner's own options sit beside `target`.
          name: "Nightly report",
          timeout: 20_000,
        }),
      ],
      providers: [ReportsService],
    }),
  );
  const reports = first.get(ReportsService);
  const run = await reports.runNow("2026-12-25");
  show("run", { status: run.status, mode: run.mode, result: run.result });
  checkEqual(
    "it succeeded on the executor, recorded mode remote",
    [run.status, run.mode],
    ["success", "remote"],
  );
  checkEqual("the executor's result is recorded here", run.result, {
    day: "2026-12-25",
    rows: 3,
  });
  const runner = reports.runner;
  check("@InjectRunner injects a RemoteRunner", runner instanceof RemoteRunner);
  checkEqual("its name, given beside target", runner.name, "Nightly report");
  await waitFor("@OnRunnerEvent heard it finish", () =>
    heard.some((record) => record.runId === run.runId),
  );
  checkEqual("it started at bootstrap", runner.status, "running");
  await first.close();
  checkEqual("app.close() stops it", runner.status, "stopped");

  step("2. registerRemoteRunnerAsync: the secret from configuration");
  process.env.REPORTS_EXECUTOR_URL = executorUrl;
  process.env.REPORTS_EXECUTOR_SECRET = SECRET;

  /** What an application's `ConfigService` does: one place that reads the environment. */
  @Injectable()
  class ExecutorConfig {
    get(
      key: "REPORTS_EXECUTOR_URL" | "REPORTS_EXECUTOR_SECRET",
    ): string | undefined {
      return process.env[key];
    }
  }

  @Module({ providers: [ExecutorConfig], exports: [ExecutorConfig] })
  class ConfigModule {}

  const second = await boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteRunnerAsync({
          id: "nightly-report",
          imports: [ConfigModule],
          inject: [ExecutorConfig],
          useFactory: (config: ExecutorConfig) => ({
            target: {
              url: config.get("REPORTS_EXECUTOR_URL")!,
              secret: config.get("REPORTS_EXECUTOR_SECRET")!,
            },
          }),
        }),
      ],
      providers: [ReportsService],
    }),
  );
  closers.push(() => second.close());
  const configured = await second.get(ReportsService).runNow("monday");
  checkEqual(
    "the run goes through the target the factory built",
    configured.result,
    { day: "monday", rows: 3 },
  );
  await second.close();
  closers.pop();

  step("3. What the boot refuses");
  const refusals: [string, Parameters<typeof Module>[0], RegExp][] = [
    [
      "an id another runner already has",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunner({
            id: "nightly-report",
            target: { url: executorUrl, secret: SECRET },
          }),
          BunJobsModule.registerRunner({
            id: "nightly-report",
            file: import.meta.path,
          }),
        ],
      },
      /A runner with id "nightly-report" is already registered/,
    ],
    [
      "a secret the configuration lacks",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunnerAsync({
            id: "nightly-report",
            useFactory: () => ({
              target: {
                url: executorUrl,
                secret: process.env.REPORTS_EXECUTOR_SECRET_UNSET!,
              },
            }),
          }),
        ],
      },
      /secret/,
    ],
    [
      "a secret shorter than 32 bytes",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunner({
            id: "nightly-report",
            target: { url: executorUrl, secret: "too-short" },
          }),
        ],
      },
      /every key of secret must be at least 32 bytes/,
    ],
    [
      "an async factory that answers with nothing",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunnerAsync({
            id: "nightly-report",
            useFactory: () => undefined as never,
          }),
        ],
      },
      /the factory for runner "nightly-report" must return \{ target, \.\.\.options \}, not undefined/,
    ],
  ];
  for (const [label, metadata, message] of refusals) {
    await checkRejects(label, () => boot(moduleOf(metadata)), {
      name: "ConfigError",
      message,
    });
  }
} finally {
  for (const close of closers.reverse()) {
    await close();
  }
}

summary();
